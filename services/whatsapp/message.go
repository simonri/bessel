package main

import (
	"context"
	"fmt"
	"os"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

// message is what Bessel takes: api/whatsapp/schemas.py, IncomingMessage.
type message struct {
	ChatID    string  `json:"chat_id"`
	MessageID string  `json:"message_id"`
	ChatName  string  `json:"chat_name"`
	IsGroup   bool    `json:"is_group"`
	Sender    *string `json:"sender"`
	// SenderID and Called stay here: they are what Sender is worked out from.
	SenderID string    `json:"sender_id,omitempty"`
	Called   string    `json:"called,omitempty"`
	SentAt   time.Time `json:"sent_at"`
	Text     *string   `json:"text"`
	// Reaction is set when this is a reaction to the message MessageID, and empty when it was taken back.
	Reaction *string `json:"reaction,omitempty"`
	// Vote is set when this is a vote in the poll MessageID, and empty when it was taken back.
	Vote *string `json:"vote,omitempty"`
	// ReplyTo is the message this one answers.
	ReplyTo *quote `json:"reply_to,omitempty"`
}

// reaction is what Bessel takes: api/whatsapp/schemas.py, IncomingReaction.
type reaction struct {
	ChatID    string    `json:"chat_id"`
	MessageID string    `json:"message_id"`
	SenderID  string    `json:"sender_id"`
	Sender    *string   `json:"sender"`
	ReactedAt time.Time `json:"reacted_at"`
	Kind      string    `json:"kind"`
	Emoji     *string   `json:"emoji"`
}

// ownID is the sender id of the user's own reactions.
const ownID = "me"

// split tells what was said from the reactions to it.
func split(all []message) (messages []message, reactions []reaction) {
	messages, reactions = []message{}, []reaction{}
	for _, m := range all {
		kind, given := "emoji", m.Reaction
		if m.Vote != nil {
			kind, given = "vote", m.Vote
		}
		if given == nil {
			m.SenderID = ""
			messages = append(messages, m)
			continue
		}
		r := reaction{ChatID: m.ChatID, MessageID: m.MessageID, SenderID: m.SenderID, Sender: m.Sender, ReactedAt: m.SentAt, Kind: kind}
		if r.SenderID == "" {
			r.SenderID = ownID
		}
		if *given != "" {
			r.Emoji = given
		}
		reactions = append(reactions, r)
	}
	return messages, reactions
}

const (
	maxText     = 60_000
	maxName     = 200
	maxReaction = 50
	maxVote     = 500
)

// convert gives what to store for an event, without names. A deleted message has no
// text; an edited one goes by the id of the message it changes. View-once messages,
// status updates and channels are left alone.
func convert(evt *events.Message) (message, bool) {
	chat := evt.Info.Chat
	if evt.IsViewOnce || evt.Message.GetAudioMessage().GetViewOnce() || (chat.Server != types.DefaultUserServer && chat.Server != types.HiddenUserServer && chat.Server != types.GroupServer) {
		return message{}, false
	}
	m := message{MessageID: evt.Info.ID, IsGroup: chat.Server == types.GroupServer, SentAt: evt.Info.Timestamp.UTC()}
	body := evt.Message
	if r := body.GetReactionMessage(); r != nil {
		emoji := clean(r.GetText(), maxReaction)
		m.MessageID, m.Reaction = r.GetKey().GetID(), &emoji
		if at := r.GetSenderTimestampMS(); at > 0 {
			m.SentAt = time.UnixMilli(at).UTC()
		}
		return m, m.MessageID != ""
	}
	if change := body.GetProtocolMessage(); change != nil {
		switch change.GetType() {
		case waE2E.ProtocolMessage_REVOKE:
			m.MessageID = change.GetKey().GetID()
			return m, m.MessageID != ""
		case waE2E.ProtocolMessage_MESSAGE_EDIT:
			m.MessageID, body = change.GetKey().GetID(), change.GetEditedMessage()
		default:
			return message{}, false
		}
	}
	text := clean(content(body), maxText)
	m.Text, m.ReplyTo = &text, quoted(body)
	return m, text != "" && m.MessageID != ""
}

func clean(text string, most int) string {
	text = strings.TrimSpace(strings.ToValidUTF8(strings.ReplaceAll(text, "\x00", ""), ""))
	if utf8.RuneCountInString(text) > most {
		text = string([]rune(text)[:most])
	}
	return text
}

// names tells who is who, from the phone's contacts and what people call themselves.
type names struct {
	client *whatsmeow.Client
	// options are those of a poll that was seen before.
	options func(pollID string) []string
	mu      sync.Mutex
	groups  map[string]string
}

func (n *names) learn(conversations []*waHistorySync.Conversation) {
	n.mu.Lock()
	defer n.mu.Unlock()
	for _, c := range conversations {
		if c.GetName() != "" && strings.HasSuffix(c.GetID(), "@"+types.GroupServer) {
			n.groups[c.GetID()] = c.GetName()
		}
	}
}

func (n *names) fromHistory(chat string, m *waWeb.WebMessageInfo) *events.Message {
	jid, err := types.ParseJID(chat)
	if err != nil || m.GetMessage() == nil {
		return nil
	}
	evt, err := n.client.ParseWebMessage(jid, m)
	if err != nil {
		return nil
	}
	return evt
}

// reactions are the ones an earlier message had when the phone sent it.
func (n *names) reactions(chat string, m *waWeb.WebMessageInfo) []*events.Message {
	var found []*events.Message
	for _, r := range m.GetReactions() {
		// Who reacted is told as for a message of its own, whose key this is.
		evt := n.fromHistory(chat, &waWeb.WebMessageInfo{
			Key: r.GetKey(),
			Message: &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{
				Key: m.GetKey(), Text: r.Text, SenderTimestampMS: r.SenderTimestampMS,
			}},
			MessageTimestamp: m.MessageTimestamp,
		})
		if evt != nil {
			found = append(found, evt)
		}
	}
	return found
}

// votes are the ones an earlier poll had when the phone sent it.
func (n *names) votes(ctx context.Context, chat string, m *waWeb.WebMessageInfo) []message {
	var found []message
	for _, u := range m.GetPollUpdates() {
		evt := n.fromHistory(chat, &waWeb.WebMessageInfo{Key: u.GetPollUpdateMessageKey(), Message: &waE2E.Message{}, MessageTimestamp: m.MessageTimestamp})
		if evt == nil {
			continue
		}
		if vote, ok := n.vote(ctx, evt, m.GetKey().GetID(), u.GetSenderTimestampMS(), u.GetVote()); ok {
			found = append(found, vote)
		}
	}
	return found
}

func (n *names) vote(ctx context.Context, evt *events.Message, poll string, at int64, vote *waE2E.PollVoteMessage) (message, bool) {
	names := chosen(n.options(poll), vote.GetSelectedOptions())
	if len(names) == 0 && len(vote.GetSelectedOptions()) > 0 {
		// The poll is from before the reader, so what was voted for has no name.
		return message{}, false
	}
	choice := clean(strings.Join(names, ", "), maxVote)
	m := message{MessageID: poll, IsGroup: evt.Info.Chat.Server == types.GroupServer, SentAt: evt.Info.Timestamp.UTC(), Vote: &choice}
	if at > 0 {
		m.SentAt = time.UnixMilli(at).UTC()
	}
	return n.addressed(ctx, evt, m), poll != ""
}

func (n *names) message(ctx context.Context, evt *events.Message) (message, bool) {
	if update := evt.Message.GetPollUpdateMessage(); update != nil {
		vote, err := n.client.DecryptPollVote(ctx, evt)
		if err != nil {
			fmt.Fprintln(os.Stderr, "Couldn't read a vote in a poll")
			return message{}, false
		}
		return n.vote(ctx, evt, update.GetPollCreationMessageKey().GetID(), update.GetSenderTimestampMS(), vote)
	}
	if evt.Message.GetEncReactionMessage() != nil {
		// In some groups reactions are encrypted once more.
		opened, err := n.client.DecryptReaction(ctx, evt)
		if err != nil {
			fmt.Fprintln(os.Stderr, "Couldn't read a reaction")
			return message{}, false
		}
		if opened.Key == nil {
			opened.Key = evt.Message.GetEncReactionMessage().GetTargetMessageKey()
		}
		plain := *evt
		plain.Message = &waE2E.Message{ReactionMessage: opened}
		evt = &plain
	}
	m, ok := convert(evt)
	if !ok {
		return m, false
	}
	return n.addressed(ctx, evt, m), true
}

// addressed says which chat it is in and who it is from.
func (n *names) addressed(ctx context.Context, evt *events.Message, m message) message {
	m.ChatID = n.person(ctx, evt.Info.Chat).String()
	if m.IsGroup {
		// What the history called it: the program that passes it on is another one, and can't ask about a group that was left.
		m.ChatName = n.known(m.ChatID)
	}
	if !evt.Info.IsFromMe {
		m.SenderID, m.Called = n.person(ctx, evt.Info.Sender).String(), evt.Info.PushName
	}
	return m
}

// named puts names on a message as it leaves. History arrives before the contacts do, and
// before it is known which anonymous id is whose number.
func (n *names) named(ctx context.Context, m message) message {
	called := m.Called
	if m.SenderID != "" {
		if sender, err := types.ParseJID(m.SenderID); err == nil {
			sender = n.person(ctx, sender)
			name := n.name(ctx, sender, called)
			m.SenderID, m.Sender = sender.String(), &name
		}
	}
	m.Called = ""
	if q := m.ReplyTo; q != nil {
		about := *q
		sender, err := types.ParseJID(q.SenderID)
		if name := "Someone"; err != nil || sender.User == "" {
			about.Sender = &name
		} else if !n.isMe(sender) {
			name = n.name(ctx, n.person(ctx, sender), "")
			about.Sender = &name
		}
		about.SenderID = ""
		m.ReplyTo = &about
	}
	chat, err := types.ParseJID(m.ChatID)
	if err == nil {
		chat = n.person(ctx, chat)
		m.ChatID = chat.String()
	}
	switch {
	case err != nil:
		m.ChatName = "Unknown"
	case m.IsGroup:
		m.ChatName = firstName(n.group(ctx, chat), m.ChatName, "A group")
	default:
		m.ChatName = n.name(ctx, chat, called)
	}
	return m
}

// person is one address per person: WhatsApp uses both a phone number and an anonymous id.
func (n *names) person(ctx context.Context, jid types.JID) types.JID {
	jid = jid.ToNonAD()
	if jid.Server == types.HiddenUserServer {
		if number, err := n.client.Store.LIDs.GetPNForLID(ctx, jid); err == nil && !number.IsEmpty() {
			return number.ToNonAD()
		}
	}
	return jid
}

func (n *names) name(ctx context.Context, jid types.JID, called string) string {
	contact, _ := n.client.Store.Contacts.GetContact(ctx, jid)
	number := "+" + jid.User
	if jid.Server == types.HiddenUserServer {
		number = "Someone"
	}
	return firstName(contact.FullName, contact.FirstName, called, contact.PushName, contact.BusinessName, number)
}

func firstName(names ...string) string {
	for _, name := range names {
		if name = clean(name, maxName); name != "" {
			return name
		}
	}
	return "Unknown"
}

func (n *names) known(group string) string {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.groups[group]
}

// group is what the group is called now, or "" when WhatsApp can't be asked; then it is asked again next time.
func (n *names) group(ctx context.Context, jid types.JID) string {
	id := jid.String()
	if name := n.known(id); name != "" || !n.client.IsLoggedIn() {
		return name
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	info, err := n.client.GetGroupInfo(ctx, jid)
	if err != nil {
		return ""
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	n.groups[id] = info.Name
	return info.Name
}
