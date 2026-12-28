package main

import (
	"bytes"
	"context"
	"encoding/json"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waAdv"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/store/sqlstore"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	waLog "go.mau.fi/whatsmeow/util/log"
	"google.golang.org/protobuf/proto"
)

// Everything the reader may ask of WhatsApp. Nothing that sends or changes belongs here.
var reads = []string{"AddEventHandlerWithSuccessStatus", "Connect", "DecryptPollVote", "DecryptReaction", "Disconnect", "Download", "FetchAppState", "GetGroupInfo", "GetQRChannel", "IsLoggedIn", "Logout", "ParseWebMessage", "WaitForConnection"}

func TestOnlyReads(t *testing.T) {
	files, _ := filepath.Glob("*.go")
	calls := regexp.MustCompile(`\bclient\.(\w+)\(`)
	found := 0
	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}
		source, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		for _, call := range calls.FindAllStringSubmatch(string(source), -1) {
			found++
			if !slices.Contains(reads, call[1]) {
				t.Errorf("%s calls client.%s, which isn't on the list of reads", file, call[1])
			}
		}
	}
	if found < len(reads) {
		t.Errorf("only %d calls found: the test no longer sees them", found)
	}
}

var anna = types.NewJID("46700000000", types.DefaultUserServer)

func event(chat types.JID, m *waE2E.Message) *events.Message {
	return &events.Message{
		Info:    types.MessageInfo{ID: "new", Timestamp: time.Unix(1_700_000_000, 0), MessageSource: types.MessageSource{Chat: chat, Sender: anna}},
		Message: m,
	}
}

func text(s string) *waE2E.Message { return &waE2E.Message{Conversation: proto.String(s)} }

func change(kind waE2E.ProtocolMessage_Type, edited *waE2E.Message) *waE2E.Message {
	return &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: &kind, Key: &waCommon.MessageKey{ID: proto.String("first")}, EditedMessage: edited}}
}

func TestConvert(t *testing.T) {
	viewOnce := event(anna, text("Gone soon"))
	viewOnce.IsViewOnce = true
	none := "none"
	for name, c := range map[string]struct {
		evt  *events.Message
		id   string
		text *string
		ok   bool
	}{
		"text":            {event(anna, text("Hi")), "new", proto.String("Hi"), true},
		"photo":           {event(anna, &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Caption: proto.String("The lake")}}), "new", proto.String("[photo] The lake"), true},
		"edit":            {event(anna, change(waE2E.ProtocolMessage_MESSAGE_EDIT, text("Hello"))), "first", proto.String("Hello"), true},
		"deletion":        {event(anna, change(waE2E.ProtocolMessage_REVOKE, nil)), "first", nil, true},
		"other changes":   {event(anna, change(waE2E.ProtocolMessage_EPHEMERAL_SETTING, nil)), "", &none, false},
		"view once":       {viewOnce, "", &none, false},
		"status update":   {event(types.StatusBroadcastJID, text("Look")), "", &none, false},
		"channel":         {event(types.NewJID("1", types.NewsletterServer), text("News")), "", &none, false},
		"null characters": {event(anna, text("a\x00b")), "new", proto.String("ab"), true},
	} {
		got, ok := convert(c.evt)
		if ok != c.ok {
			t.Errorf("%s: kept = %v", name, ok)
		}
		if !ok {
			continue
		}
		if got.MessageID != c.id || (got.Text == nil) != (c.text == nil) || (got.Text != nil && *got.Text != *c.text) {
			t.Errorf("%s: got %+v", name, got)
		}
	}
	if got, _ := convert(event(types.NewJID("1", types.GroupServer), text("Hi"))); !got.IsGroup {
		t.Error("a group isn't known as one")
	}
}

func TestOutboxKeepsMessagesUntilBesselHasThem(t *testing.T) {
	box, err := openOutbox("file:" + filepath.Join(t.TempDir(), "outbox.db"))
	if err != nil {
		t.Fatal(err)
	}
	hi := "Hi"
	for range batch + 1 {
		if err := box.add(message{ChatID: "a", MessageID: "1", ChatName: "Anna", Text: &hi}); err != nil {
			t.Fatal(err)
		}
	}
	box.named = func(_ context.Context, m message) message {
		m.ChatName = "Anna, by now"
		return m
	}
	status := http.StatusInternalServerError
	var received int
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Messages  []message
			Reactions []reaction
		}
		raw, _ := io.ReadAll(r.Body)
		if err := json.Unmarshal(raw, &body); err != nil || r.Header.Get("X-Api-Key") != "token" || r.URL.Path != "/v1/whatsapp/messages" {
			t.Errorf("bad request: %v %s", err, r.URL.Path)
		}
		received = len(body.Messages) + len(body.Reactions)
		if received > 0 && body.Messages[0].ChatName != "Anna, by now" {
			t.Errorf("left with an old name: %s", body.Messages[0].ChatName)
		}
		w.WriteHeader(status)
	}))
	defer server.Close()

	if _, err := box.send(context.Background(), server.URL, "token"); err == nil {
		t.Error("a refusal passed for a success")
	}
	if n, _ := box.count(); n != batch+1 {
		t.Errorf("%d left after a refusal", n)
	}
	status = http.StatusNoContent
	for _, want := range []int{batch, 1, 0} {
		if _, err := box.send(context.Background(), server.URL+"/", "token"); err != nil || received != want {
			t.Errorf("sent %d, want %d: %v", received, want, err)
		}
	}
	if n, _ := box.count(); n != 0 {
		t.Errorf("%d left after it was passed on", n)
	}
}

func TestAMessageIsReceivedOnlyOnceItIsStored(t *testing.T) {
	box, err := openOutbox("file:" + filepath.Join(t.TempDir(), "outbox.db"))
	if err != nil {
		t.Fatal(err)
	}
	box.retry = time.Millisecond
	ctx, stop := context.WithCancel(context.Background())
	client := newNames(t).client
	listen(ctx, client, box, &history{})
	arrive := func() (failed bool) { return client.DangerousInternals().DispatchEvent(event(anna, text("Hi"))) }
	exec := func(statement string) {
		t.Helper()
		if _, err := box.db.Exec(statement); err != nil {
			t.Fatal(err)
		}
	}

	exec("ALTER TABLE outbox RENAME TO away")
	received := make(chan bool)
	go func() { received <- !arrive() }()
	select {
	case <-received:
		t.Fatal("answered before it was stored")
	case <-time.After(50 * time.Millisecond):
	}
	exec("ALTER TABLE away RENAME TO outbox")
	if !<-received {
		t.Error("stored, but not received")
	}
	if n, _ := box.count(); n != 1 {
		t.Errorf("%d stored", n)
	}

	exec("DROP TABLE outbox")
	stop()
	if failed := arrive(); !failed {
		t.Error("lost: received without being stored")
	}
}

func TestProgressAsJSONIsALineEach(t *testing.T) {
	var out bytes.Buffer
	tell := asJSON{json.NewEncoder(&out)}
	if err := tell.code("a code"); err != nil {
		t.Fatal(err)
	}
	tell.history(12, true)
	tell.done()
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 3 || lines[1] != `{"messages":12,"quiet":true,"step":"history"}` || lines[2] != `{"step":"done"}` {
		t.Fatalf("got %q", lines)
	}
	var code struct{ PNG []byte }
	if err := json.Unmarshal([]byte(lines[0]), &code); err != nil {
		t.Fatal(err)
	}
	if _, err := png.Decode(bytes.NewReader(code.PNG)); err != nil {
		t.Errorf("the code isn't a picture: %v", err)
	}
}

func reacts(emoji string) *waE2E.Message {
	return &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Key: &waCommon.MessageKey{ID: proto.String("first")}, Text: &emoji, SenderTimestampMS: proto.Int64(1_700_000_005_000)}}
}

func TestAReactionGoesByTheMessageItIsAbout(t *testing.T) {
	ctx, n := context.Background(), newNames(t)
	mine := event(anna, reacts("x"))
	mine.Info.IsFromMe = true
	var all []message
	for _, evt := range []*events.Message{event(anna, text("Hi")), event(anna, reacts("x")), event(anna, reacts("")), mine} {
		m, ok := n.message(ctx, evt)
		if !ok {
			t.Fatal("not kept")
		}
		all = append(all, n.named(ctx, m))
	}
	messages, reactions := split(all)
	if len(messages) != 1 || *messages[0].Text != "Hi" || messages[0].SenderID != "" {
		t.Errorf("messages: %+v", messages)
	}
	if len(reactions) != 3 {
		t.Fatalf("reactions: %+v", reactions)
	}
	given, taken, own := reactions[0], reactions[1], reactions[2]
	if given.MessageID != "first" || given.ChatID != anna.String() || given.SenderID != anna.String() || given.Sender == nil || *given.Emoji != "x" || given.ReactedAt.Unix() != 1_700_000_005 {
		t.Errorf("given: %+v", given)
	}
	if taken.Emoji != nil {
		t.Errorf("taken back, but still %q", *taken.Emoji)
	}
	if own.SenderID != ownID || own.Sender != nil {
		t.Errorf("own: %+v", own)
	}
}

func TestTheHistoryTellsWhoReacted(t *testing.T) {
	ctx, n := context.Background(), newNames(t)
	group, bo := types.NewJID("123", types.GroupServer), types.NewJID("46722222222", types.DefaultUserServer)
	key := func(id string, fromMe bool, from string) *waCommon.MessageKey {
		return &waCommon.MessageKey{ID: &id, FromMe: &fromMe, RemoteJID: proto.String(group.String()), Participant: &from}
	}
	earlier := &waWeb.WebMessageInfo{
		Key: key("first", false, anna.String()), Message: text("Hi"), MessageTimestamp: proto.Uint64(1_700_000_000),
		Reactions: []*waWeb.Reaction{
			{Key: key("a", false, bo.String()), Text: proto.String("x"), SenderTimestampMS: proto.Int64(1_700_000_005_000)},
			{Key: key("b", true, ""), Text: proto.String("y")},
		},
	}
	var senders []string
	for _, evt := range n.reactions(group.String(), earlier) {
		m, ok := n.message(ctx, evt)
		if !ok || m.MessageID != "first" || m.ChatID != group.String() {
			t.Errorf("got %+v", m)
		}
		_, reactions := split([]message{m})
		senders = append(senders, reactions[0].SenderID)
	}
	if !slices.Equal(senders, []string{bo.String(), ownID}) {
		t.Errorf("reacted: %v", senders)
	}
}

// newNames has a linked client that isn't connected.
func newNames(t *testing.T) *names {
	db, err := sqlstore.New(context.Background(), "sqlite", "file:"+filepath.Join(t.TempDir(), "s.db")+"?_pragma=foreign_keys(1)", waLog.Noop)
	if err != nil {
		t.Fatal(err)
	}
	device := db.NewDevice()
	me := types.NewADJID("46711111111", 0, 2)
	device.ID = &me
	device.Account = &waAdv.ADVSignedDeviceIdentity{Details: []byte{1}, AccountSignatureKey: make([]byte, 32), AccountSignature: make([]byte, 64), DeviceSignature: make([]byte, 64)}
	if err := db.PutDevice(context.Background(), device); err != nil {
		t.Fatal(err)
	}
	return &names{client: whatsmeow.NewClient(device, waLog.Noop), groups: map[string]string{}}
}

// The program that links knows the group's name; the one that passes messages on starts without it.
func TestAGroupKeepsTheNameItHadInTheHistory(t *testing.T) {
	ctx, group := context.Background(), types.NewJID("123", types.GroupServer)
	linking := newNames(t)
	linking.learn([]*waHistorySync.Conversation{{ID: proto.String(group.String()), Name: proto.String("Family")}})
	m, _ := linking.message(ctx, event(group, text("Hi")))
	reading := newNames(t)
	if got := reading.named(ctx, m).ChatName; got != "Family" {
		t.Errorf("called %q", got)
	}
	if name, remembered := reading.groups[group.String()]; remembered {
		t.Errorf("a failed lookup is kept as %q", name)
	}
}

func TestOnePersonIsOneChatOnceTheirNumberIsKnown(t *testing.T) {
	ctx, n := context.Background(), newNames(t)
	anonymous := types.NewJID("999", types.HiddenUserServer)
	before, _ := n.message(ctx, event(anonymous, text("one")))
	if err := n.client.Store.LIDs.PutLIDMapping(ctx, anonymous, anna); err != nil {
		t.Fatal(err)
	}
	if got := n.named(ctx, before).ChatID; got != anna.String() {
		t.Errorf("sent as %s", got)
	}
}

func TestHistoryIsOverWhenThePhoneHasSentItAll(t *testing.T) {
	start := time.Now()
	at := func(d time.Duration) time.Time { return start.Add(d) }
	part := func(kind waHistorySync.HistorySync_HistorySyncType, progress uint32) *waHistorySync.HistorySync {
		return &waHistorySync.HistorySync{SyncType: kind.Enum(), Progress: proto.Uint32(progress)}
	}
	expect := func(h *history, d time.Duration, quiet, over bool) {
		t.Helper()
		if q, o := h.state(at(d)); q != quiet || o != over {
			t.Errorf("after %s: quiet %v and over %v, want %v and %v", d, q, o, quiet, over)
		}
	}

	slow := &history{}
	slow.start(start)
	slow.arriving()
	expect(slow, time.Hour, false, false)

	told := &history{}
	told.start(start)
	told.part(part(waHistorySync.HistorySync_RECENT, 100), at(time.Second))
	expect(told, 22*time.Second, true, false)
	told.part(part(waHistorySync.HistorySync_FULL, 100), at(30*time.Second))
	expect(told, 40*time.Second, false, false)
	expect(told, 50*time.Second, true, true)

	untold := &history{}
	untold.start(start)
	untold.part(part(waHistorySync.HistorySync_FULL, 60), at(0))
	expect(untold, 119*time.Second, true, false)
	expect(untold, 2*time.Minute, true, true)

	silent := &history{}
	silent.start(start)
	expect(silent, 4*time.Minute, false, false)
	expect(silent, 5*time.Minute, false, true)
}
