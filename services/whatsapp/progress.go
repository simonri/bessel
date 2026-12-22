package main

import (
	"encoding/json"
	"fmt"
	"os"

	"github.com/mdp/qrterminal/v3"
	"rsc.io/qr"
)

// progress is told how linking goes, for whoever is waiting for it.
type progress interface {
	code(code string) error
	history(messages int)
	done()
}

type asText struct{}

func (asText) code(code string) error {
	fmt.Println("\nOn your phone: WhatsApp > Linked devices > Link a device")
	qrterminal.GenerateHalfBlock(code, qrterminal.L, os.Stdout)
	return nil
}

func (asText) history(messages int) {
	if messages == 0 {
		fmt.Println("Linked. Getting the earlier messages from your phone; keep WhatsApp open there.")
		return
	}
	fmt.Printf("%d messages\n", messages)
}

func (asText) done() {
	fmt.Println("Done. Start the reader with: systemctl --user enable --now bessel-whatsapp")
}

// asJSON is what the desktop app reads: apps/desktop/src/whatsapp-core.ts.
type asJSON struct{ out *json.Encoder }

func (j asJSON) code(code string) error {
	image, err := qr.Encode(code, qr.L)
	if err != nil {
		return err
	}
	image.Scale = 8
	return j.out.Encode(map[string]any{"step": "code", "png": image.PNG()})
}

func (j asJSON) history(messages int) {
	_ = j.out.Encode(map[string]any{"step": "history", "messages": messages})
}

func (j asJSON) done() { _ = j.out.Encode(map[string]any{"step": "done"}) }
