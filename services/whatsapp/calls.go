package main

import (
	"context"
	"fmt"
	"os"
	"sync"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/appstate"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

// Calls are kept as messages, so a chat reads in the order things happened. They come from two places:
// the phone's call log, which it shares with linked devices but has only been seen to hold the calls the user
// made, and the ringing itself, which is all there is about a call someone else made.
const (
	answered    = "answered"
	notAnswered = "not answered"
	declined    = "declined"
)

func callText(video, group bool, outcome string) string {
	kind := "voice call"
	if video {
		kind = "video call"
	}
	if group {
		kind = "group " + kind
	}
	if outcome != "" {
		kind += ", " + outcome
	}
	return "[" + kind + "]"
}

func lasted(d time.Duration) string {
	if d <= 0 {
		return answered
	}
	if d < time.Minute {
		return fmt.Sprintf("%d s", int(d.Seconds()))
	}
	minutes := int(d.Round(time.Minute).Minutes())
	if minutes < 60 {
		return fmt.Sprintf("%d min", minutes)
	}
	return fmt.Sprintf("%d h %d min", minutes/60, minutes%60)
}

// callMessage goes by the call's own id, so what is learned later about a call replaces what was known. Without a
// caller, the user made it.
func (n *names) callMessage(ctx context.Context, id string, chat, caller types.JID, at time.Time, text string) (message, bool) {
	isGroup := chat.Server == types.GroupServer
	if id == "" || chat.User == "" || (chat.Server != types.DefaultUserServer && chat.Server != types.HiddenUserServer && !isGroup) {
		return message{}, false
	}
	m := message{ChatID: n.person(ctx, chat).String(), MessageID: "call-" + id, IsGroup: isGroup, SentAt: at.UTC(), Text: &text}
	if isGroup {
		m.ChatName = n.known(m.ChatID)
	}
	if !caller.IsEmpty() {
		m.SenderID = n.person(ctx, caller).String()
	}
	return m, true
}

func (n *names) isMe(jid types.JID) bool {
	own := n.client.Store
	return jid.User != "" && ((own.ID != nil && jid.User == own.ID.User) || jid.User == own.LID.User)
}

// logged is a call from the phone's call log. Who made it is told by the creator: the phone marks every call as
// incoming, the user's own too.
func (n *names) logged(ctx context.Context, r *waSyncAction.CallLogRecord) (message, bool) {
	creator, _ := types.ParseJID(r.GetCallCreatorJID())
	mine := n.isMe(creator)
	if creator.IsEmpty() || r.GetStartTime() <= 0 {
		return message{}, false
	}
	var caller types.JID
	if !mine {
		caller = creator
	}
	chat, _ := types.ParseJID(r.GetGroupJID())
	others := 0
	for _, p := range r.GetParticipants() {
		if jid, err := types.ParseJID(p.GetUserJID()); err == nil && !n.isMe(jid) {
			others++
			if chat.IsEmpty() && mine {
				chat = jid
			}
		}
	}
	if chat.IsEmpty() {
		chat = caller
	}
	var outcome string
	switch r.GetCallResult() {
	case waSyncAction.CallLogRecord_CONNECTED:
		outcome = lasted(time.Duration(r.GetDuration()) * time.Second)
	case waSyncAction.CallLogRecord_ACCEPTEDELSEWHERE:
		outcome = answered
	case waSyncAction.CallLogRecord_REJECTED:
		outcome = declined
	case waSyncAction.CallLogRecord_MISSED, waSyncAction.CallLogRecord_CANCELLED, waSyncAction.CallLogRecord_UNAVAILABLE, waSyncAction.CallLogRecord_ABANDONED:
		outcome = notAnswered
	case waSyncAction.CallLogRecord_FAILED:
		outcome = "failed"
	case waSyncAction.CallLogRecord_ONGOING:
	default:
		return message{}, false
	}
	text := callText(r.GetIsVideo(), others > 1 || chat.Server == types.GroupServer, outcome)
	return n.callMessage(ctx, r.GetCallID(), chat, caller, seconds(r.GetStartTime()), text)
}

// seconds reads a time that is given in seconds in the call log and in milliseconds elsewhere.
func seconds(t int64) time.Time {
	if t > 1e11 {
		return time.UnixMilli(t)
	}
	return time.Unix(t, 0)
}

// ringing follows the calls that come in, from the first ring until they are over.
type ringing struct {
	names *names
	mu    sync.Mutex
	calls map[string]*incoming
}

type incoming struct {
	at, answered time.Time
	video, group bool
	outcome      string
}

// heard gives what is known of a call after an event about it. It isn't kept when it says nothing new.
func (r *ringing) heard(ctx context.Context, raw any) (message, bool) {
	var meta types.BasicCallMeta
	switch evt := raw.(type) {
	case *events.CallOffer:
		meta = evt.BasicCallMeta
	case *events.CallOfferNotice:
		meta = evt.BasicCallMeta
	case *events.CallReject:
		meta = evt.BasicCallMeta
	case *events.CallTerminate:
		meta = evt.BasicCallMeta
	default:
		return message{}, false
	}
	caller := meta.CallCreator
	if caller.IsEmpty() {
		caller = meta.From
	}
	if r.names.isMe(caller) || meta.CallID == "" {
		return message{}, false
	}

	r.mu.Lock()
	defer r.mu.Unlock()
	c, known := r.calls[meta.CallID]
	if !known {
		c = &incoming{at: meta.Timestamp, group: !meta.GroupJID.IsEmpty()}
	}
	switch evt := raw.(type) {
	case *events.CallOffer:
		if evt.Data != nil {
			_, c.video = evt.Data.GetOptionalChildByTag("video")
		}
	case *events.CallOfferNotice:
		c.video, c.group = evt.Media == "video", c.group || evt.Type == "group"
	case *events.CallReject:
		if !r.names.isMe(meta.From) {
			return message{}, false
		}
		c.outcome = declined
	case *events.CallTerminate:
		switch {
		case evt.Reason == "accepted_elsewhere":
			c.answered, c.outcome = meta.Timestamp, answered
		case evt.Reason == "rejected_elsewhere":
			c.outcome = declined
		case !c.answered.IsZero():
			c.outcome = lasted(meta.Timestamp.Sub(c.answered))
		case c.outcome == "":
			c.outcome = notAnswered
		}
		// What WhatsApp says here isn't documented. The reason says nothing about who called.
		fmt.Printf("A call ended: %q\n", evt.Reason)
	}
	for id, old := range r.calls {
		if meta.Timestamp.Sub(old.at) > 24*time.Hour {
			delete(r.calls, id)
		}
	}
	r.calls[meta.CallID] = c

	chat := meta.GroupJID
	if chat.IsEmpty() {
		chat = caller
	}
	return r.names.callMessage(ctx, meta.CallID, chat, caller, c.at, callText(c.video, c.group, c.outcome))
}

// earlierCalls asks once for the whole call log, which is otherwise only told of as it changes.
func earlierCalls(ctx context.Context, client *whatsmeow.Client, box *outbox) {
	if err := client.FetchAppState(ctx, appstate.WAPatchRegular, true, false); err != nil {
		fmt.Fprintln(os.Stderr, "Couldn't get the earlier calls, trying again at the next start:", err)
		return
	}
	if err := box.haveEarlierCalls(); err != nil {
		fmt.Fprintln(os.Stderr, "Couldn't note that the earlier calls are here:", err)
	}
}
