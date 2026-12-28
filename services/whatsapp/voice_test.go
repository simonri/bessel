package main

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
)

func newBox(t *testing.T) *outbox {
	t.Helper()
	box, err := openOutbox("file:" + filepath.Join(t.TempDir(), "outbox.db"))
	if err != nil {
		t.Fatal(err)
	}
	box.hears = true
	return box
}

func voice() *waE2E.Message {
	return &waE2E.Message{AudioMessage: &waE2E.AudioMessage{PTT: proto.Bool(true), Seconds: proto.Uint32(65)}}
}

// receive does what a message that comes in does.
func receive(t *testing.T, box *outbox, m *waE2E.Message) {
	t.Helper()
	client := newNames(t).client
	listen(context.Background(), client, box, &history{})
	if failed := client.DangerousInternals().DispatchEvent(event(anna, m)); failed {
		t.Fatal("not received")
	}
}

func waiting(t *testing.T, box *outbox) (texts []string) {
	t.Helper()
	messages, _, err := box.next()
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range messages {
		if m.Text == nil {
			texts = append(texts, "deleted")
		} else {
			texts = append(texts, *m.Text)
		}
	}
	return texts
}

func hears(box *outbox, words string, err error) *listener {
	tone, _ := os.ReadFile("testdata/tone.ogg")
	return &listener{
		box:   box,
		fetch: func(context.Context, *waE2E.AudioMessage) ([]byte, error) { return tone, err },
		hear:  func(context.Context, []byte) (string, error) { return words, nil },
	}
}

func TestAVoiceMessageIsPassedOnAtOnceAndAgainWhenItIsWrittenOut(t *testing.T) {
	box := newBox(t)
	receive(t, box, voice())
	receive(t, box, voice())
	if got := waiting(t, box); !slices.Equal(got, []string{"[voice message, 1:05]", "[voice message, 1:05]"}) {
		t.Fatalf("at once: %q", got)
	}
	l := hears(box, "See you at eight", nil)
	if worked, err := l.one(context.Background(), time.Now()); !worked || err != nil {
		t.Fatal(worked, err)
	}
	messages, _, _ := box.next()
	last := messages[len(messages)-1]
	if *last.Text != "[voice message, 1:05] See you at eight" || last.MessageID != "new" || last.SenderID != anna.String() {
		t.Errorf("then: %+v", last)
	}
	if worked, _ := l.one(context.Background(), time.Now()); worked {
		t.Error("written out twice")
	}
}

func TestADeletedVoiceMessageStaysDeleted(t *testing.T) {
	box := newBox(t)
	receive(t, box, voice())
	v, _ := box.nextVoice(time.Now())
	v.said.MessageID = "first"
	if err := box.addVoice(v.said, v.audio); err != nil {
		t.Fatal(err)
	}
	v, _ = box.nextVoice(time.Now())
	receive(t, box, change(waE2E.ProtocolMessage_REVOKE, nil))
	if err := box.writtenOut(v, "It was being heard already"); err != nil {
		t.Fatal(err)
	}
	if got := waiting(t, box); got[len(got)-1] != "deleted" {
		t.Errorf("came back: %q", got)
	}
}

func TestAVoiceMessageIsTriedAgainUntilItIsGone(t *testing.T) {
	ctx, now := context.Background(), time.Now()
	box := newBox(t)
	receive(t, box, voice())
	offline := hears(box, "", errors.New("offline"))
	if _, err := offline.one(ctx, now); err == nil {
		t.Error("said nothing about it")
	}
	if worked, _ := offline.one(ctx, now.Add(50*time.Second)); worked {
		t.Error("tried again at once")
	}
	if worked, _ := offline.one(ctx, now.Add(70*time.Second)); !worked {
		t.Error("not tried again")
	}
	if _, err := hears(box, "", errGone).one(ctx, now.Add(time.Hour)); !errors.Is(err, errGone) {
		t.Error(err)
	}
	if v, _ := box.nextVoice(now.Add(1000 * time.Hour)); v != nil {
		t.Error("still waits for what is gone")
	}
	if got := waiting(t, box); len(got) != 1 {
		t.Errorf("passed on %q", got)
	}
}

func TestSoundIsDecoded(t *testing.T) {
	sound, _ := os.ReadFile("testdata/tone.ogg")
	samples, err := decode(sound)
	if err != nil {
		t.Fatal(err)
	}
	if seconds := float64(len(samples)) / sampleRate; seconds < 1.95 || seconds > 2.1 {
		t.Errorf("%.2f seconds", seconds)
	}
	rises := 0
	middle := samples[sampleRate/2 : sampleRate*3/2]
	for i := 1; i < len(middle); i++ {
		if middle[i-1] < 0 && middle[i] >= 0 {
			rises++
		}
	}
	if rises < 435 || rises > 445 {
		t.Errorf("a tone of %d Hz, want 440", rises)
	}
	file := wav(samples)
	if len(file) != 44+2*len(samples) || binary.LittleEndian.Uint32(file[24:]) != sampleRate {
		t.Error("not a sound file of its length")
	}
}

func TestALongVoiceMessageIsSplitWhereItIsQuiet(t *testing.T) {
	samples := make([]int16, longestPart*3/2)
	for i := range samples {
		samples[i] = 1000
	}
	pause := longestPart * 5 / 6
	clear(samples[pause-sampleRate/4 : pause+sampleRate/4])
	found := parts(samples)
	if len(found) != 2 || len(found[0])+len(found[1]) != len(samples) {
		t.Fatalf("%d parts", len(found))
	}
	if off := len(found[0]) - pause; off < -sampleRate/4 || off > sampleRate/4 {
		t.Errorf("cut %d samples from the pause", off)
	}
	if short := parts(samples[:longestPart]); len(short) != 1 {
		t.Error("split without need")
	}
}

func TestOnlyTheRightModelIsUsed(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("model")) }))
	defer server.Close()
	sum := sha256.Sum256([]byte("model"))
	path := filepath.Join(t.TempDir(), "model")
	if err := fetchFile(context.Background(), server.URL, hex.EncodeToString(make([]byte, 32)), path); err == nil {
		t.Error("took another file")
	}
	if left, _ := filepath.Glob(path + "*"); len(left) != 0 {
		t.Errorf("left behind: %v", left)
	}
	if err := fetchFile(context.Background(), server.URL, hex.EncodeToString(sum[:]), path); err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(path); string(got) != "model" {
		t.Errorf("got %q", got)
	}
}
