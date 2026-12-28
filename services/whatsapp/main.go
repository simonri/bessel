// Reads WhatsApp as a linked device and passes the messages, and which calls there were, on to Bessel.
//
// It only reads: nothing here sends a message, marks one as read or shows the
// user as online, and TestOnlyReads fails if that changes.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waCompanionReg"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/store/sqlstore"
	"go.mau.fi/whatsmeow/types/events"
	waLog "go.mau.fi/whatsmeow/util/log"
	"google.golang.org/protobuf/proto"
	_ "modernc.org/sqlite"
)

// linkLost is the exit code when WhatsApp has ended the link. The service isn't
// restarted then: trying again on its own is what could get an account banned.
const linkLost = 3

const usage = `Usage:
  whatsapp-reader link     link to WhatsApp with a QR code
  whatsapp-reader link --json   the same for a program: one JSON object a line
  whatsapp-reader status   whether it is linked, as JSON
  whatsapp-reader run      read, and pass on to Bessel, until stopped
  whatsapp-reader unlink   remove the link and everything stored here`

var errLinkLost = errors.New("the link to WhatsApp has ended")

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, usage)
		os.Exit(2)
	}
	syscall.Umask(0o077)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	var err error
	switch os.Args[1] {
	case "link":
		if len(os.Args) > 2 && os.Args[2] == "--json" {
			err = link(ctx, asJSON{json.NewEncoder(os.Stdout)})
		} else {
			err = link(ctx, asText{})
		}
	case "status":
		err = status(ctx)
	case "run":
		err = run(ctx)
	case "unlink":
		err = unlink(ctx)
	default:
		err = errors.New(usage)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		if errors.Is(err, errLinkLost) {
			os.Exit(linkLost)
		}
		os.Exit(1)
	}
}

func dataDir() (string, error) {
	base := os.Getenv("XDG_DATA_HOME")
	if base == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		base = filepath.Join(home, ".local", "share")
	}
	dir := filepath.Join(base, "bessel", "whatsapp")
	return dir, os.MkdirAll(dir, 0o700)
}

func open(ctx context.Context) (*whatsmeow.Client, *outbox, error) {
	dir, err := dataDir()
	if err != nil {
		return nil, nil, err
	}
	const pragmas = "?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)&_pragma=secure_delete(1)&_txlock=immediate"
	db, err := sqlstore.New(ctx, "sqlite", "file:"+filepath.Join(dir, "session.db")+pragmas, waLog.Noop)
	if err != nil {
		return nil, nil, err
	}
	store.DeviceProps.Os = proto.String("Bessel (reads only)")
	// Asks the phone for everything it has when linking. Only computers are given it, which this is.
	store.DeviceProps.PlatformType = waCompanionReg.DeviceProps_DESKTOP.Enum()
	store.DeviceProps.RequireFullSync = proto.Bool(true)
	store.DeviceProps.HistorySyncConfig.FullSyncDaysLimit = proto.Uint32(3650)
	store.DeviceProps.HistorySyncConfig.FullSyncSizeMbLimit = proto.Uint32(10240)
	device, err := db.GetFirstDevice(ctx)
	if err != nil {
		return nil, nil, err
	}
	box, err := openOutbox("file:" + filepath.Join(dir, "outbox.db") + pragmas)
	if err != nil {
		return nil, nil, err
	}
	_, box.hears = speechProgram()
	client := whatsmeow.NewClient(device, waLog.Stdout("WhatsApp", "ERROR", false))
	// A message counts as received only once it is safely in the outbox.
	client.SynchronousAck = true
	// Decrypting works once. Kept until then, a message can be read again after a restart.
	client.EnableDecryptedEventBuffer = true
	return client, box, nil
}

// listen puts every message and call in the outbox, and reports on lost when WhatsApp ends the link.
func listen(ctx context.Context, client *whatsmeow.Client, box *outbox, earlier *history) <-chan error {
	lost := make(chan error, 1)
	end := func(why string) {
		select {
		case lost <- fmt.Errorf("%w: %s", errLinkLost, why):
		default:
		}
	}
	names := &names{client: client, groups: map[string]string{}, options: box.pollOptions}
	box.named = names.named
	keep := func(evt *events.Message) bool {
		m, ok := names.message(ctx, evt)
		if !ok {
			return true
		}
		if !box.store(ctx, m) {
			return false
		}
		if err := box.more(evt, m); err != nil {
			fmt.Fprintln(os.Stderr, "Couldn't keep all of a message:", err)
		}
		return true
	}
	calls := &ringing{names: names, calls: map[string]*incoming{}}
	keepCall := func(m message, ok bool) bool { return !ok || box.store(ctx, m) }
	// False leaves a message with WhatsApp, which sends it again.
	client.AddEventHandlerWithSuccessStatus(func(raw any) bool {
		switch evt := raw.(type) {
		case *events.Message:
			return keep(evt)
		case *events.HistorySync:
			earlier.arriving()
			names.learn(evt.Data.GetConversations())
			for _, conversation := range evt.Data.GetConversations() {
				for _, m := range conversation.GetMessages() {
					if parsed := names.fromHistory(conversation.GetID(), m.GetMessage()); parsed != nil {
						if !keep(parsed) {
							return false
						}
					}
					for _, reaction := range names.reactions(conversation.GetID(), m.GetMessage()) {
						if !keep(reaction) {
							return false
						}
					}
					for _, vote := range names.votes(ctx, conversation.GetID(), m.GetMessage()) {
						if !box.store(ctx, vote) {
							return false
						}
					}
				}
			}
			for _, record := range evt.Data.GetCallLogRecords() {
				if !keepCall(names.logged(ctx, record)) {
					return false
				}
			}
			earlier.part(evt.Data, time.Now())
		case *events.AppState:
			if record := evt.GetCallLogAction().GetCallLogRecord(); record != nil {
				return keepCall(names.logged(ctx, record))
			}
		case *events.CallOffer, *events.CallOfferNotice, *events.CallReject, *events.CallTerminate:
			return keepCall(calls.heard(ctx, evt))
		case events.PermanentDisconnect:
			end(evt.PermanentDisconnectDescription())
		}
		return true
	})
	return lost
}

func link(ctx context.Context, tell progress) error {
	client, box, err := open(ctx)
	if err != nil {
		return err
	}
	if client.Store.ID != nil {
		return errors.New("already linked: unlink first to link again")
	}
	earlier := &history{}
	lost := listen(ctx, client, box, earlier)
	codes, err := client.GetQRChannel(ctx)
	if err != nil {
		return err
	}
	if err := client.Connect(); err != nil {
		return err
	}
	defer client.Disconnect()
	linked := false
	for code := range codes {
		switch code.Event {
		case "code":
			if err := tell.code(code.Code); err != nil {
				return err
			}
		case "success":
			linked = true
		default:
			return fmt.Errorf("not linked: %s", code.Event)
		}
	}
	if !linked {
		return errors.New("not linked")
	}
	earlier.start(time.Now())
	tell.history(0, false)
	told, toldQuiet := 0, false
	for over := false; !over; {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case err := <-lost:
			return err
		case <-time.After(5 * time.Second):
		}
		messages, err := box.count()
		if err != nil {
			return err
		}
		var quiet bool
		quiet, over = earlier.state(time.Now())
		if messages != told || quiet != toldQuiet {
			told, toldQuiet = messages, quiet
			tell.history(messages, quiet)
		}
	}
	tell.done()
	return nil
}

func status(ctx context.Context) error {
	client, _, err := open(ctx)
	if err != nil {
		return err
	}
	return json.NewEncoder(os.Stdout).Encode(map[string]bool{"linked": client.Store.ID != nil})
}

func run(ctx context.Context) error {
	api, token := os.Getenv("BESSEL_API_URL"), os.Getenv("BESSEL_INGEST_TOKEN")
	if api == "" || token == "" {
		return errors.New("BESSEL_API_URL and BESSEL_INGEST_TOKEN must be set")
	}
	client, box, err := open(ctx)
	if err != nil {
		return err
	}
	if client.Store.ID == nil {
		return fmt.Errorf("%w: link it with `whatsapp-reader link`", errLinkLost)
	}
	hasCalls, err := box.hasEarlierCalls()
	if err != nil {
		return err
	}
	// Without this, a list that is fetched whole is only stored.
	client.EmitAppStateEventsOnFullSync = !hasCalls
	lost := listen(ctx, client, box, &history{})
	// Started before the network is up, it waits for it instead of giving up.
	client.InitialAutoReconnect = true
	if err := client.Connect(); err != nil {
		return err
	}
	defer client.Disconnect()
	fmt.Println("Reading.")
	if program, found := speechProgram(); found {
		dir, err := dataDir()
		if err != nil {
			return err
		}
		listener := &listener{box: box, fetch: fetcher(client), hear: parakeet(program, dir)}
		go listener.run(ctx)
	} else {
		fmt.Println("Voice messages aren't written out: bessel-parakeet isn't installed.")
	}
	go func() {
		// Names of groups are asked for as messages leave, which takes being logged in.
		if client.WaitForConnection(30*time.Second) && !hasCalls {
			earlierCalls(ctx, client, box)
		}
		box.deliver(ctx, api, token)
	}()
	select {
	case <-ctx.Done():
		return nil
	case err := <-lost:
		_ = exec.Command("notify-send", "Bessel no longer reads WhatsApp", err.Error()).Run()
		return err
	}
}

func unlink(ctx context.Context) error {
	client, _, err := open(ctx)
	if err != nil {
		return err
	}
	if client.Store.ID != nil {
		if err := client.Connect(); err != nil {
			return err
		}
		// Without an id left, WhatsApp had already removed the link.
		if !client.WaitForConnection(20*time.Second) && client.Store.ID != nil {
			return errors.New("couldn't reach WhatsApp to remove the link; try again when you're online")
		}
		if client.Store.ID != nil {
			if err := client.Logout(ctx); err != nil {
				return err
			}
		}
	}
	dir, err := dataDir()
	if err != nil {
		return err
	}
	fmt.Println("Unlinked, and everything stored here is deleted.")
	return os.RemoveAll(dir)
}
