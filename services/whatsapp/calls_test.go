package main

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

var (
	me      = types.NewJID("46711111111", types.DefaultUserServer)
	myLID   = types.NewJID("555", types.HiddenUserServer)
	family  = types.NewJID("123", types.GroupServer)
	started = time.Unix(1_700_000_000, 0).UTC()
)

func record(creator types.JID, result waSyncAction.CallLogRecord_CallResult, duration int64, with ...types.JID) *waSyncAction.CallLogRecord {
	r := &waSyncAction.CallLogRecord{
		CallID: proto.String("A1"), CallCreatorJID: proto.String(creator.String()), CallResult: &result, Duration: &duration,
		StartTime: proto.Int64(started.Unix()),
		// What the phone says of every call, whoever made it.
		IsIncoming: proto.Bool(true),
	}
	for _, jid := range with {
		r.Participants = append(r.Participants, &waSyncAction.CallLogRecord_ParticipantInfo{UserJID: proto.String(jid.String())})
	}
	return r
}

func TestTheCallLogBecomesMessages(t *testing.T) {
	n := newNames(t)
	n.client.Store.LID = myLID
	bo := types.NewJID("46722222222", types.DefaultUserServer)
	video := record(me, waSyncAction.CallLogRecord_CONNECTED, 5575, anna)
	video.IsVideo = proto.Bool(true)
	group := record(anna, waSyncAction.CallLogRecord_MISSED, 0, anna, bo, me)
	group.GroupJID = proto.String(family.String())
	almostAnHour := record(me, waSyncAction.CallLogRecord_CONNECTED, 3580, anna)
	millis := record(me, waSyncAction.CallLogRecord_CONNECTED, 42, anna)
	millis.StartTime = proto.Int64(started.UnixMilli())
	for name, c := range map[string]struct {
		record *waSyncAction.CallLogRecord
		chat   types.JID
		sender string
		text   string
	}{
		"mine":              {record(me, waSyncAction.CallLogRecord_CONNECTED, 522, anna), anna, "", "[voice call, 9 min]"},
		"mine by my lid":    {record(myLID, waSyncAction.CallLogRecord_MISSED, 0, anna), anna, "", "[voice call, not answered]"},
		"me among the rest": {record(me, waSyncAction.CallLogRecord_REJECTED, 0, me, anna), anna, "", "[voice call, declined]"},
		"theirs":            {record(anna, waSyncAction.CallLogRecord_CONNECTED, 0, me), anna, anna.String(), "[voice call, answered]"},
		"video":             {video, anna, "", "[video call, 1 h 33 min]"},
		"group":             {group, family, anna.String(), "[group voice call, not answered]"},
		"several people":    {record(me, waSyncAction.CallLogRecord_FAILED, 0, anna, bo), anna, "", "[group voice call, failed]"},
		"almost an hour":    {almostAnHour, anna, "", "[voice call, 1 h 0 min]"},
		"in milliseconds":   {millis, anna, "", "[voice call, 42 s]"},
	} {
		m, ok := n.logged(context.Background(), c.record)
		if !ok {
			t.Errorf("%s: not kept", name)
			continue
		}
		if m.ChatID != c.chat.String() || m.SenderID != c.sender || *m.Text != c.text || !m.SentAt.Equal(started) || m.MessageID != "call-A1" || m.IsGroup != (c.chat == family) {
			t.Errorf("%s: got %+v, %q", name, m, *m.Text)
		}
	}
	for name, r := range map[string]*waSyncAction.CallLogRecord{
		"upcoming":    record(me, waSyncAction.CallLogRecord_UPCOMING, 0, anna),
		"by nobody":   record(types.EmptyJID, waSyncAction.CallLogRecord_MISSED, 0, anna),
		"with no one": record(me, waSyncAction.CallLogRecord_MISSED, 0),
	} {
		if m, ok := n.logged(context.Background(), r); ok {
			t.Errorf("%s: kept as %+v", name, m)
		}
	}
}

func meta(from types.JID, after time.Duration) types.BasicCallMeta {
	return types.BasicCallMeta{From: from, CallCreator: anna, CallID: "B2", Timestamp: started.Add(after)}
}

func TestACallThatComesIn(t *testing.T) {
	offer := &events.CallOffer{BasicCallMeta: meta(anna, 0), Data: &waBinary.Node{Tag: "offer", Content: []waBinary.Node{{Tag: "audio"}}}}
	video := &events.CallOffer{BasicCallMeta: meta(anna, 0), Data: &waBinary.Node{Tag: "offer", Content: []waBinary.Node{{Tag: "audio"}, {Tag: "video"}}}}
	notice := &events.CallOfferNotice{BasicCallMeta: meta(anna, 0), Media: "video", Type: "group"}
	notice.GroupJID = family
	end := func(reason string, after time.Duration) *events.CallTerminate {
		return &events.CallTerminate{BasicCallMeta: meta(anna, after), Reason: reason}
	}
	for name, c := range map[string]struct {
		heard []any
		text  string
	}{
		"ringing":              {[]any{offer}, "[voice call]"},
		"missed":               {[]any{offer, end("timeout", time.Minute)}, "[voice call, not answered]"},
		"answered":             {[]any{video, end("accepted_elsewhere", time.Second)}, "[video call, answered]"},
		"answered, then ended": {[]any{offer, end("accepted_elsewhere", time.Second), end("", 5*time.Minute+time.Second)}, "[voice call, 5 min]"},
		"declined":             {[]any{offer, end("rejected_elsewhere", time.Second), end("", time.Minute)}, "[voice call, declined]"},
		"declined by phone":    {[]any{offer, &events.CallReject{BasicCallMeta: meta(me, time.Second)}}, "[voice call, declined]"},
		"in a group":           {[]any{notice}, "[group video call]"},
	} {
		calls := &ringing{names: newNames(t), calls: map[string]*incoming{}}
		var m message
		for _, evt := range c.heard {
			var ok bool
			if m, ok = calls.heard(context.Background(), evt); !ok {
				t.Fatalf("%s: %T not kept", name, evt)
			}
		}
		if *m.Text != c.text || !m.SentAt.Equal(started) || m.SenderID != anna.String() || m.MessageID != "call-B2" {
			t.Errorf("%s: got %+v, %q", name, m, *m.Text)
		}
		if in := m.ChatID == family.String(); in != (name == "in a group") || (!in && m.ChatID != anna.String()) {
			t.Errorf("%s: in %s", name, m.ChatID)
		}
	}
}

func TestWhatIsHeardOfMyOwnCallsIsLeftToTheCallLog(t *testing.T) {
	calls := &ringing{names: newNames(t), calls: map[string]*incoming{}}
	mine := types.BasicCallMeta{From: anna, CallCreator: me, CallID: "C3", Timestamp: started}
	for _, evt := range []any{&events.CallTerminate{BasicCallMeta: mine}, &events.CallReject{BasicCallMeta: mine}, &events.CallReject{BasicCallMeta: meta(anna, 0)}} {
		if m, ok := calls.heard(context.Background(), evt); ok {
			t.Errorf("%T kept as %+v", evt, m)
		}
	}
}

func TestCallsReachTheOutbox(t *testing.T) {
	box, err := openOutbox("file:" + filepath.Join(t.TempDir(), "outbox.db"))
	if err != nil {
		t.Fatal(err)
	}
	client := newNames(t).client
	listen(context.Background(), client, box, &history{})
	missed := record(me, waSyncAction.CallLogRecord_MISSED, 0, anna)
	for i, evt := range []any{
		&events.AppState{Index: []string{"call_log"}, SyncActionValue: &waSyncAction.SyncActionValue{CallLogAction: &waSyncAction.CallLogAction{CallLogRecord: missed}}},
		&events.HistorySync{Data: &waHistorySync.HistorySync{CallLogRecords: []*waSyncAction.CallLogRecord{missed}}},
		&events.CallOffer{BasicCallMeta: meta(anna, 0)},
		&events.CallOfferNotice{BasicCallMeta: meta(anna, 0)},
		&events.CallReject{BasicCallMeta: meta(me, 0)},
		&events.CallTerminate{BasicCallMeta: meta(anna, 0)},
	} {
		client.DangerousInternals().DispatchEvent(evt)
		if n, _ := box.count(); n != i+1 {
			t.Fatalf("%d kept after %T", n, evt)
		}
	}
	client.DangerousInternals().DispatchEvent(&events.AppState{Index: []string{"star"}, SyncActionValue: &waSyncAction.SyncActionValue{}})
	if n, _ := box.count(); n != 6 {
		t.Errorf("%d kept after something that isn't a call", n)
	}
}

func TestTheEarlierCallsAreAskedForOnce(t *testing.T) {
	file := "file:" + filepath.Join(t.TempDir(), "outbox.db")
	for _, want := range []bool{false, true} {
		box, err := openOutbox(file)
		if err != nil {
			t.Fatal(err)
		}
		if has, err := box.hasEarlierCalls(); has != want || err != nil {
			t.Errorf("has them: %v, want %v: %v", has, want, err)
		}
		if err := box.haveEarlierCalls(); err != nil {
			t.Fatal(err)
		}
		_ = box.db.Close()
	}
}
