package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

const (
	batch     = 200
	lookEvery = 10 * time.Second
	// Said even when there is nothing new, so Bessel knows the reader is running.
	signOfLife = 10 * time.Minute
)

// outbox holds messages until Bessel has them. They are deleted here once it does.
type outbox struct {
	db *sql.DB
	// named finishes a message just before it is passed on.
	named func(context.Context, message) message
	// retry is how long to wait the first time a message can't be stored.
	retry time.Duration
}

func openOutbox(dsn string) (*outbox, error) {
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	_, err = db.Exec("CREATE TABLE IF NOT EXISTS outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, message TEXT NOT NULL)")
	return &outbox{db: db, retry: time.Second, named: func(_ context.Context, m message) message { return m }}, err
}

// The database's version number says whether the calls from before calls were read have been asked for.
func (o *outbox) hasEarlierCalls() (bool, error) {
	var version int
	err := o.db.QueryRow("PRAGMA user_version").Scan(&version)
	return version >= 1, err
}

func (o *outbox) haveEarlierCalls() error {
	_, err := o.db.Exec("PRAGMA user_version = 1")
	return err
}

func (o *outbox) add(m message) error {
	raw, err := json.Marshal(m)
	if err != nil {
		return err
	}
	_, err = o.db.Exec("INSERT INTO outbox (message) VALUES (?)", string(raw))
	return err
}

// store adds a message however long that takes, such as while the disk is full. It
// gives up only when the program is stopping.
func (o *outbox) store(ctx context.Context, m message) bool {
	for wait := o.retry; ; wait = min(wait*2, time.Minute) {
		err := o.add(m)
		if err == nil {
			return true
		}
		fmt.Fprintln(os.Stderr, "Couldn't store a message, trying again:", err)
		select {
		case <-ctx.Done():
			return false
		case <-time.After(wait):
		}
	}
}

func (o *outbox) count() (n int, err error) {
	err = o.db.QueryRow("SELECT count(*) FROM outbox").Scan(&n)
	return n, err
}

// next gives the oldest messages and the id of the last one of them.
func (o *outbox) next() (messages []message, last int64, err error) {
	rows, err := o.db.Query("SELECT id, message FROM outbox ORDER BY id LIMIT ?", batch)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	messages = []message{}
	for rows.Next() {
		var raw string
		if err := rows.Scan(&last, &raw); err != nil {
			return nil, 0, err
		}
		var m message
		if err := json.Unmarshal([]byte(raw), &m); err != nil {
			return nil, 0, err
		}
		messages = append(messages, m)
	}
	return messages, last, rows.Err()
}

// send passes on one batch, and says how many messages were in it.
func (o *outbox) send(ctx context.Context, api, token string) (int, error) {
	messages, last, err := o.next()
	if err != nil {
		return 0, err
	}
	for i := range messages {
		messages[i] = o.named(ctx, messages[i])
	}
	said, reactions := split(messages)
	body, err := json.Marshal(map[string]any{"messages": said, "reactions": reactions})
	if err != nil {
		return 0, err
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimSuffix(api, "/")+"/v1/whatsapp/messages", bytes.NewReader(body))
	if err != nil {
		return 0, err
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Api-Key", token)
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return 0, err
	}
	defer response.Body.Close()
	_, _ = io.Copy(io.Discard, response.Body)
	if response.StatusCode/100 != 2 {
		return 0, fmt.Errorf("Bessel answered %s", response.Status)
	}
	_, err = o.db.Exec("DELETE FROM outbox WHERE id <= ?", last)
	return len(messages), err
}

func (o *outbox) deliver(ctx context.Context, api, token string) {
	var said time.Time
	wait := lookEvery
	for {
		waiting, err := o.count()
		if err == nil && (waiting > 0 || time.Since(said) > signOfLife) {
			if _, err = o.send(ctx, api, token); err == nil {
				said = time.Now()
			}
		}
		switch {
		case err != nil && ctx.Err() == nil:
			fmt.Fprintln(os.Stderr, "Not passed on, trying again:", err)
			wait = min(wait*2, 10*time.Minute)
		case waiting > batch:
			wait = time.Second
		default:
			wait = lookEvery
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
	}
}
