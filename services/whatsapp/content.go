package main

import (
	"crypto/sha256"
	"fmt"
	"slices"
	"strings"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
)

// content is what a message says. Pictures and the like are named, not fetched; what is said in a voice message comes later.
func content(m *waE2E.Message) string {
	with := func(kind string, words ...string) string {
		words = slices.DeleteFunc(words, func(word string) bool { return strings.TrimSpace(word) == "" })
		return strings.TrimSpace("[" + kind + "] " + strings.Join(words, ", "))
	}
	switch {
	case m.GetConversation() != "":
		return m.GetConversation()
	case m.GetExtendedTextMessage() != nil:
		return m.GetExtendedTextMessage().GetText()
	case m.GetImageMessage() != nil:
		return with("photo", m.GetImageMessage().GetCaption())
	case m.GetVideoMessage().GetGifPlayback():
		return with("gif", m.GetVideoMessage().GetCaption())
	case m.GetVideoMessage() != nil:
		return with("video", m.GetVideoMessage().GetCaption())
	case m.GetPtvMessage() != nil:
		return with("video message")
	case m.GetDocumentMessage() != nil:
		return with("document", m.GetDocumentMessage().GetCaption())
	case m.GetAudioMessage() != nil:
		return voiceText(m.GetAudioMessage(), "")
	case m.GetStickerMessage() != nil:
		return with("sticker", m.GetStickerMessage().GetEmojis(), m.GetStickerMessage().GetAccessibilityLabel())
	case m.GetStickerPackMessage() != nil:
		return with("sticker pack", m.GetStickerPackMessage().GetName())
	case m.GetContactMessage() != nil:
		return with("contact", card(m.GetContactMessage()))
	case m.GetContactsArrayMessage() != nil:
		var cards []string
		for _, contact := range m.GetContactsArrayMessage().GetContacts() {
			cards = append(cards, card(contact))
		}
		return with("contacts", strings.Join(cards, "; "))
	case pollIn(m) != nil:
		return with("poll", pollIn(m).GetName()) + "\n- " + strings.Join(options(pollIn(m)), "\n- ")
	case m.GetEventMessage() != nil:
		event := m.GetEventMessage()
		kind := "event"
		if event.GetIsCanceled() {
			kind = "cancelled event"
		}
		var at string
		if event.GetStartTime() > 0 {
			at = seconds(event.GetStartTime()).UTC().Format("2006-01-02 15:04 UTC")
		}
		return with(kind, event.GetName(), at, event.GetLocation().GetName(), event.GetDescription())
	case m.GetLocationMessage() != nil:
		return with("location", m.GetLocationMessage().GetName())
	case m.GetLiveLocationMessage() != nil:
		return with("live location", m.GetLiveLocationMessage().GetCaption())
	case m.GetGroupInviteMessage() != nil:
		return with("invite to a group", m.GetGroupInviteMessage().GetGroupName(), m.GetGroupInviteMessage().GetCaption())
	}
	return ""
}

func voiceText(audio *waE2E.AudioMessage, said string) string {
	if !audio.GetPTT() {
		return "[audio file]"
	}
	length := ""
	if s := audio.GetSeconds(); s > 0 {
		length = fmt.Sprintf(", %d:%02d", s/60, s%60)
	}
	return strings.TrimSpace("[voice message" + length + "] " + said)
}

// card is a shared contact's name and numbers.
func card(contact *waE2E.ContactMessage) string {
	words := []string{contact.GetDisplayName()}
	for line := range strings.Lines(contact.GetVcard()) {
		field, number, found := strings.Cut(strings.TrimSpace(line), ":")
		// Numbers can be in a group of their own, as in "item1.TEL".
		_, name, grouped := strings.Cut(field, ".")
		if !grouped {
			name = field
		}
		if found && (name == "TEL" || strings.HasPrefix(name, "TEL;")) {
			words = append(words, number)
		}
	}
	return strings.Join(words, " ")
}

func pollIn(m *waE2E.Message) *waE2E.PollCreationMessage {
	for _, poll := range []*waE2E.PollCreationMessage{m.GetPollCreationMessage(), m.GetPollCreationMessageV2(), m.GetPollCreationMessageV3()} {
		if poll != nil {
			return poll
		}
	}
	if inner := m.GetPollCreationMessageV4().GetMessage(); inner != nil {
		return pollIn(inner)
	}
	return nil
}

func options(poll *waE2E.PollCreationMessage) []string {
	var names []string
	for _, option := range poll.GetOptions() {
		names = append(names, option.GetOptionName())
	}
	return names
}

// chosen gives the options a vote is for. A vote names them only by their hash.
func chosen(names []string, votes [][]byte) []string {
	var found []string
	for _, name := range names {
		hash := sha256.Sum256([]byte(name))
		if slices.ContainsFunc(votes, func(vote []byte) bool { return string(vote) == string(hash[:]) }) {
			found = append(found, name)
		}
	}
	return found
}

// quote is the message another one answers.
type quote struct {
	MessageID string `json:"message_id"`
	// SenderID stays here: Sender is worked out from it.
	SenderID string  `json:"sender_id,omitempty"`
	Sender   *string `json:"sender"`
	Text     *string `json:"text"`
}

const maxQuote = 300

func quoted(m *waE2E.Message) *quote {
	for _, part := range []interface{ GetContextInfo() *waE2E.ContextInfo }{
		m.GetExtendedTextMessage(), m.GetImageMessage(), m.GetVideoMessage(), m.GetPtvMessage(), m.GetAudioMessage(), m.GetDocumentMessage(),
		m.GetStickerMessage(), m.GetContactMessage(), m.GetContactsArrayMessage(), m.GetLocationMessage(), m.GetLiveLocationMessage(),
		m.GetEventMessage(), pollIn(m),
	} {
		about := part.GetContextInfo()
		if about.GetStanzaID() == "" {
			continue
		}
		q := &quote{MessageID: about.GetStanzaID(), SenderID: about.GetParticipant()}
		original := about.GetQuotedMessage()
		for _, wrapped := range []*waE2E.FutureProofMessage{original.GetEphemeralMessage(), original.GetDocumentWithCaptionMessage()} {
			if wrapped.GetMessage() != nil {
				original = wrapped.GetMessage()
			}
		}
		text := content(original)
		if about.GetRemoteJID() == types.StatusBroadcastJID.String() {
			text = "[status update] " + text
		}
		if text = clean(text, maxQuote); text != "" {
			q.Text = &text
		}
		return q
	}
	return nil
}

// seconds reads a time that is given in seconds in some places and in milliseconds in others.
func seconds(t int64) time.Time {
	if t > 1e11 {
		return time.UnixMilli(t)
	}
	return time.Unix(t, 0)
}
