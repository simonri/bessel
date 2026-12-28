package main

import (
	"context"
	"crypto/sha256"
	"slices"
	"testing"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
)

func poll() *waE2E.PollCreationMessage {
	return &waE2E.PollCreationMessage{
		Name:    proto.String("When?"),
		Options: []*waE2E.PollCreationMessage_Option{{OptionName: proto.String("Friday")}, {OptionName: proto.String("Saturday")}},
	}
}

func TestContentNamesWhatIsNotText(t *testing.T) {
	anna := &waE2E.ContactMessage{
		DisplayName: proto.String("Anna"),
		Vcard:       proto.String("BEGIN:VCARD\r\nFN:Anna\r\nitem1.TEL;waid=1:+1 555\r\nTEL:+1 556\r\nNOTE:TEL is above\r\nEND:VCARD"),
	}
	for want, m := range map[string]*waE2E.Message{
		"[sticker] x, A cat waves":           {StickerMessage: &waE2E.StickerMessage{Emojis: proto.String("x"), AccessibilityLabel: proto.String("A cat waves")}},
		"[sticker]":                          {StickerMessage: &waE2E.StickerMessage{}},
		"[gif] Ha":                           {VideoMessage: &waE2E.VideoMessage{GifPlayback: proto.Bool(true), Caption: proto.String("Ha")}},
		"[video] Ha":                         {VideoMessage: &waE2E.VideoMessage{Caption: proto.String("Ha")}},
		"[contact] Anna +1 555 +1 556":       {ContactMessage: anna},
		"[contacts] Anna +1 555 +1 556; B":   {ContactsArrayMessage: &waE2E.ContactsArrayMessage{Contacts: []*waE2E.ContactMessage{anna, {DisplayName: proto.String("B")}}}},
		"[poll] When?\n- Friday\n- Saturday": {PollCreationMessageV3: poll()},
		"[event] Dinner, 2023-11-14 22:13 UTC, Town": {EventMessage: &waE2E.EventMessage{
			Name: proto.String("Dinner"), StartTime: proto.Int64(1_700_000_000), Location: &waE2E.LocationMessage{Name: proto.String("Town")},
		}},
		"[audio file]":          {AudioMessage: &waE2E.AudioMessage{Seconds: proto.Uint32(5)}},
		"[voice message, 0:05]": {AudioMessage: &waE2E.AudioMessage{PTT: proto.Bool(true), Seconds: proto.Uint32(5)}},
	} {
		if got := content(m); got != want {
			t.Errorf("got %q, want %q", got, want)
		}
	}
}

func TestAViewOnceVoiceMessageIsLeftAlone(t *testing.T) {
	m := voice()
	m.AudioMessage.ViewOnce = proto.Bool(true)
	if got, ok := convert(event(anna, m)); ok {
		t.Errorf("kept %+v", got)
	}
}

func TestAReplySaysWhatItAnswers(t *testing.T) {
	ctx, n := context.Background(), newNames(t)
	reply := func(from string, quoted *waE2E.Message, in string) quote {
		t.Helper()
		m, ok := n.message(ctx, event(anna, &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{
			Text:        proto.String("Yes"),
			ContextInfo: &waE2E.ContextInfo{StanzaID: proto.String("first"), Participant: &from, QuotedMessage: quoted, RemoteJID: &in},
		}}))
		if !ok || m.ReplyTo == nil {
			t.Fatalf("no reply in %+v", m)
		}
		return *n.named(ctx, m).ReplyTo
	}
	theirs := reply(anna.String(), text("Dinner?"), "")
	if theirs.MessageID != "first" || *theirs.Sender != "+"+anna.User || *theirs.Text != "Dinner?" || theirs.SenderID != "" {
		t.Errorf("theirs: %+v", theirs)
	}
	mine := reply("46711111111@s.whatsapp.net", &waE2E.Message{ImageMessage: &waE2E.ImageMessage{}}, types.StatusBroadcastJID.String())
	if mine.Sender != nil || *mine.Text != "[status update] [photo]" {
		t.Errorf("mine: %+v", mine)
	}
	if once := reply(anna.String(), &waE2E.Message{ViewOnceMessage: &waE2E.FutureProofMessage{Message: text("Gone")}}, ""); once.Text != nil {
		t.Errorf("kept a view-once message: %q", *once.Text)
	}
	if m, _ := n.message(ctx, event(anna, text("Hi"))); m.ReplyTo != nil {
		t.Error("answers nothing")
	}
}

func TestVotesAreNamedByTheirPoll(t *testing.T) {
	ctx, n, box := context.Background(), newNames(t), newBox(t)
	n.options = box.pollOptions
	receive(t, box, &waE2E.Message{PollCreationMessage: poll()})
	hash := func(option string) []byte { h := sha256.Sum256([]byte(option)); return h[:] }
	voted := func(id string, options ...[]byte) []message {
		return n.votes(ctx, anna.String(), &waWeb.WebMessageInfo{
			Key: &waCommon.MessageKey{ID: &id},
			PollUpdates: []*waWeb.PollUpdate{{
				PollUpdateMessageKey: &waCommon.MessageKey{ID: proto.String("vote"), FromMe: proto.Bool(false)},
				Vote:                 &waE2E.PollVoteMessage{SelectedOptions: options}, SenderTimestampMS: proto.Int64(1_700_000_005_000),
			}},
		})
	}
	all := slices.Concat(voted("new", hash("Saturday"), hash("Friday")), voted("new"))
	_, reactions := split(all)
	if len(reactions) != 2 || reactions[0].Kind != "vote" || *reactions[0].Emoji != "Friday, Saturday" || reactions[0].SenderID != anna.String() || reactions[0].MessageID != "new" {
		t.Fatalf("got %+v", reactions)
	}
	if reactions[1].Emoji != nil {
		t.Error("taken back, but still there")
	}
	if unknown := voted("another", hash("Friday")); len(unknown) != 0 {
		t.Errorf("a vote in an unknown poll: %+v", unknown)
	}
}
