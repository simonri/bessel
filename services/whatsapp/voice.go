package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/pion/opus"
	"github.com/pion/opus/pkg/oggreader"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
)

// Voice messages are written out on this computer: the sound is fetched, held in memory and never kept or passed on.
const (
	sampleRate = 16_000
	// The program's need for memory grows with the square of the length, so long messages are heard in parts.
	longestPart = 60 * sampleRate
	// Less than this is a slip of the finger, in which the model still hears words.
	shortestVoice = sampleRate
	mostTries     = 8

	modelName   = "ggml-parakeet-tdt-0.6b-v3-q4_k.bin"
	modelURL    = "https://huggingface.co/ggml-org/parakeet-GGUF/resolve/main/" + modelName
	modelSHA256 = "8b205b8b39c6535e153de6fb11c51db46125d45c4f16ba496fe41a0fe71b885e"
)

var errGone = errors.New("the sound is no longer there")

// listener writes out the voice messages that wait in the outbox, one at a time and when the computer has time to spare.
type listener struct {
	box   *outbox
	fetch func(context.Context, *waE2E.AudioMessage) ([]byte, error)
	hear  func(ctx context.Context, wav []byte) (string, error)
}

type waitingVoice struct {
	id    int64
	tries int
	said  message
	audio *waE2E.AudioMessage
}

// addVoice keeps what it takes to fetch the sound, until it is written out.
func (o *outbox) addVoice(m message, audio *waE2E.AudioMessage) error {
	raw, err := json.Marshal(m)
	if err != nil {
		return err
	}
	sound, err := proto.Marshal(audio)
	if err != nil {
		return err
	}
	// The phone can send it again.
	if err := o.forgetVoice(m.MessageID); err != nil {
		return err
	}
	_, err = o.db.Exec("INSERT INTO voice (message_id, message, audio, next_try) VALUES (?, ?, ?, 0)", m.MessageID, string(raw), sound)
	return err
}

func (o *outbox) forgetVoice(messageID string) error {
	_, err := o.db.Exec("DELETE FROM voice WHERE message_id = ?", messageID)
	return err
}

// nextVoice is the newest one whose turn it is: those from the history can wait.
func (o *outbox) nextVoice(now time.Time) (*waitingVoice, error) {
	rows, err := o.db.Query("SELECT id, tries, message, audio FROM voice WHERE next_try <= ? ORDER BY id DESC LIMIT 1", now.Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	if !rows.Next() {
		return nil, rows.Err()
	}
	var raw string
	var sound []byte
	v := &waitingVoice{audio: &waE2E.AudioMessage{}}
	if err := rows.Scan(&v.id, &v.tries, &raw, &sound); err != nil {
		return nil, err
	}
	return v, errors.Join(json.Unmarshal([]byte(raw), &v.said), proto.Unmarshal(sound, v.audio))
}

// writtenOut passes the message on again, now with what was said. One that was deleted meanwhile stays deleted.
func (o *outbox) writtenOut(v *waitingVoice, said string) error {
	text := clean(voiceText(v.audio, said), maxText)
	v.said.Text = &text
	raw, err := json.Marshal(v.said)
	if err != nil {
		return err
	}
	tx, err := o.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	result, err := tx.Exec("DELETE FROM voice WHERE id = ?", v.id)
	if err != nil {
		return err
	}
	if n, err := result.RowsAffected(); err != nil || n == 0 {
		return err
	}
	if _, err := tx.Exec("INSERT INTO outbox (message) VALUES (?)", string(raw)); err != nil {
		return err
	}
	return tx.Commit()
}

func (o *outbox) tryVoiceLater(v *waitingVoice, now time.Time) error {
	wait := time.Minute << v.tries
	_, err := o.db.Exec("UPDATE voice SET tries = tries + 1, next_try = ? WHERE id = ?", now.Add(wait).Unix(), v.id)
	return err
}

func (l *listener) run(ctx context.Context) {
	for {
		worked, err := l.one(ctx, time.Now())
		if err != nil && ctx.Err() == nil {
			fmt.Fprintln(os.Stderr, "A voice message wasn't written out:", err)
		}
		wait := lookEvery
		if worked {
			wait = time.Second
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
	}
}

// one writes out a voice message, and says whether there was one.
func (l *listener) one(ctx context.Context, now time.Time) (bool, error) {
	v, err := l.box.nextVoice(now)
	if v == nil || err != nil {
		return false, err
	}
	said, err := l.write(ctx, v.audio)
	switch {
	case err == nil:
		return true, l.box.writtenOut(v, said)
	case ctx.Err() != nil:
		return true, err
	case errors.Is(err, errGone) || v.tries+1 >= mostTries:
		return true, errors.Join(err, l.box.forgetVoice(v.said.MessageID))
	}
	return true, errors.Join(err, l.box.tryVoiceLater(v, now))
}

func (l *listener) write(ctx context.Context, audio *waE2E.AudioMessage) (string, error) {
	sound, err := l.fetch(ctx, audio)
	if err != nil {
		return "", err
	}
	samples, err := decode(sound)
	if err != nil {
		return "", err
	}
	var said []string
	for _, part := range parts(samples) {
		if len(part) < shortestVoice {
			continue
		}
		words, err := l.hear(ctx, wav(part))
		if err != nil {
			return "", err
		}
		if words != "" {
			said = append(said, words)
		}
	}
	return strings.Join(said, " "), nil
}

// fetcher gets the sound from WhatsApp, which doesn't tell the sender: that takes marking it as played.
func fetcher(client *whatsmeow.Client) func(context.Context, *waE2E.AudioMessage) ([]byte, error) {
	return func(ctx context.Context, audio *waE2E.AudioMessage) ([]byte, error) {
		ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
		defer cancel()
		sound, err := client.Download(ctx, audio)
		for _, gone := range []error{whatsmeow.ErrMediaDownloadFailedWith403, whatsmeow.ErrMediaDownloadFailedWith404, whatsmeow.ErrMediaDownloadFailedWith410} {
			if errors.Is(err, gone) {
				return nil, errGone
			}
		}
		return sound, err
	}
}

// decode reads WhatsApp's kind of sound, Opus in Ogg.
func decode(sound []byte) ([]int16, error) {
	reader, _, err := oggreader.NewWith(bytes.NewReader(sound))
	if err != nil {
		return nil, err
	}
	decoder, err := opus.NewDecoderWithOutput(sampleRate, 1)
	if err != nil {
		return nil, err
	}
	var samples []int16
	// The longest a packet can be is 120 ms.
	out := make([]int16, sampleRate*120/1000)
	for {
		packet, _, err := reader.ParseNextPacket()
		if errors.Is(err, io.EOF) {
			return samples, nil
		}
		if err != nil {
			return nil, err
		}
		if bytes.HasPrefix(packet, []byte("OpusTags")) || len(packet) == 0 {
			continue
		}
		n, err := decoder.DecodeToInt16(packet, out)
		if err != nil {
			return nil, err
		}
		samples = append(samples, out[:n]...)
	}
}

// parts splits what is too long at the quietest place in the last third, so that no word is cut.
func parts(samples []int16) [][]int16 {
	var found [][]int16
	const window = sampleRate / 5
	for len(samples) > longestPart {
		cut, least := longestPart, int64(1<<62)
		for from := longestPart * 2 / 3; from+window <= longestPart; from += window / 2 {
			var loud int64
			for _, sample := range samples[from : from+window] {
				loud += max(int64(sample), -int64(sample))
			}
			if loud < least {
				cut, least = from+window/2, loud
			}
		}
		found = append(found, samples[:cut])
		samples = samples[cut:]
	}
	return append(found, samples)
}

func wav(samples []int16) []byte {
	var out bytes.Buffer
	size := uint32(len(samples) * 2)
	out.WriteString("RIFF")
	_ = binary.Write(&out, binary.LittleEndian, 36+size)
	out.WriteString("WAVEfmt ")
	_ = binary.Write(&out, binary.LittleEndian, struct {
		Size                        uint32
		Format, Channels            uint16
		Rate, BytesASecond          uint32
		BytesASample, BitsInASample uint16
	}{16, 1, 1, sampleRate, sampleRate * 2, 2, 16})
	out.WriteString("data")
	_ = binary.Write(&out, binary.LittleEndian, size)
	_ = binary.Write(&out, binary.LittleEndian, samples)
	return out.Bytes()
}

// speechProgram is installed beside the reader, or not at all: then voice messages are only named.
func speechProgram() (string, bool) {
	own, err := os.Executable()
	if err != nil {
		return "", false
	}
	program := filepath.Join(filepath.Dir(own), "bessel-parakeet")
	_, err = os.Stat(program)
	return program, err == nil
}

// parakeet hears with a model that is fetched the first time it is needed.
func parakeet(program, dir string) func(context.Context, []byte) (string, error) {
	model := filepath.Join(dir, modelName)
	return func(ctx context.Context, wav []byte) (string, error) {
		if _, err := os.Stat(model); err != nil {
			fmt.Println("Getting the speech model, 416 MB.")
			if err := fetchFile(ctx, modelURL, modelSHA256, model); err != nil {
				return "", fmt.Errorf("the speech model: %w", err)
			}
		}
		ctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
		defer cancel()
		threads := min(4, max(1, runtime.NumCPU()/2))
		command := exec.CommandContext(ctx, program, "-m", model, "-f", "-", "-t", fmt.Sprint(threads), "-np", "-ng")
		// The token to Bessel is in this program's own surroundings.
		command.Env = []string{}
		command.Stdin = bytes.NewReader(wav)
		var said bytes.Buffer
		command.Stdout = &said
		if err := command.Start(); err != nil {
			return "", err
		}
		_ = syscall.Setpriority(syscall.PRIO_PROCESS, command.Process.Pid, 19)
		if err := command.Wait(); err != nil {
			return "", err
		}
		return strings.Join(strings.Fields(said.String()), " "), nil
	}
}

// fetchFile puts a file in place once all of it is there and is the one that was asked for.
func fetchFile(ctx context.Context, url, sum, path string) error {
	ctx, cancel := context.WithTimeout(ctx, time.Hour)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("got %s", response.Status)
	}
	part, err := os.Create(path + ".part")
	if err != nil {
		return err
	}
	defer os.Remove(part.Name())
	hash := sha256.New()
	_, err = io.Copy(io.MultiWriter(part, hash), response.Body)
	if err = errors.Join(err, part.Close()); err != nil {
		return err
	}
	if hex.EncodeToString(hash.Sum(nil)) != sum {
		return errors.New("it isn't the file that was expected")
	}
	return os.Rename(part.Name(), path)
}
