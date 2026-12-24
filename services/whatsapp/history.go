package main

import (
	"sync"
	"time"

	"go.mau.fi/whatsmeow/proto/waHistorySync"
)

const (
	// The phone gathers its messages before it sends the first part.
	untilFirstPart = 5 * time.Minute
	// Not every phone says which part is the last.
	untilOver = 2 * time.Minute
	// The parts don't always arrive in order, so the last one isn't the end at once.
	untilQuiet = 20 * time.Second
)

// history follows the earlier messages as the phone sends them, in parts, to know when they have all come.
// New messages that happen to arrive meanwhile say nothing about that.
type history struct {
	mu     sync.Mutex
	latest time.Time
	parts  int
	last   bool
	// storing counts the parts that have come but aren't in the outbox yet.
	storing int
}

func (h *history) start(now time.Time) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.parts == 0 {
		h.latest = now
	}
}

func (h *history) arriving() {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.storing++
}

func (h *history) part(data *waHistorySync.HistorySync, now time.Time) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.latest = now
	h.parts++
	h.storing--
	if data.GetSyncType() == waHistorySync.HistorySync_FULL && data.GetProgress() >= 100 {
		h.last = true
	}
}

// state says whether it has gone quiet, so this may be all, and whether it is over.
func (h *history) state(now time.Time) (quiet, over bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	silence := now.Sub(h.latest)
	switch {
	case h.storing > 0:
		return false, false
	case h.parts == 0:
		return false, silence >= untilFirstPart
	case h.last:
		return silence >= untilQuiet, silence >= untilQuiet
	default:
		return silence >= untilQuiet, silence >= untilOver
	}
}
