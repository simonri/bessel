# WhatsApp reader

Links to WhatsApp as a device of its own and passes the messages on to Bessel, where Claude can read and search them. It
only reads: it never sends a message or marks one as read, and a test holds the list of what it may ask of WhatsApp.

Calls are kept as messages in the same chat, such as `[voice call, 9 min]` or `[video call, not answered]`: who called,
when and how it ended, never what was said. Calls the user made come from the phone's call log, with how long they lasted.
Calls to the user aren't in it, so they are noted as they ring: they are missing from before the reader could do this and
possibly from while it was off, and often say only `answered`.

Voice messages are written out as `[voice message, 0:32] what was said`. The message is passed on at once and again with the
words: the reader fetches the sound, `bessel-parakeet` hears it on this computer at the lowest priority, and it is thrown away.
The sender isn't told. The first one fetches a model of 416 MB; with less than a second of sound, sound that WhatsApp no
longer has, or without `bessel-parakeet`, only `[voice message, 0:32]` is kept. English is best, about one word in twenty is
wrong; Swedish is much worse.

A message that answers another keeps which one, and its beginning. Stickers, polls with who voted for what, shared contacts,
events and GIFs are named in brackets. Votes in polls from before the reader could do this can't be told.

Reactions are kept with the message they are about: who, which emoji and when, and one that is taken back is removed. Those
from before the reader could do this only come when linking anew.

Users link it in the desktop app: Settings > Integrations > Add more > WhatsApp. The app bundles the program, installs it
as the systemd user service `bessel-whatsapp` and keeps it up to date. On a dev checkout, `make install` does the same.

It isn't made or approved by WhatsApp. When WhatsApp ends the link, the reader stops and says so instead of trying again.

Built on [whatsmeow](https://github.com/tulir/whatsmeow), which is under the Mozilla Public License 2.0; its source is at
that address, in the version `go.mod` names. `bessel-parakeet` is `parakeet-cli` of
[whisper.cpp](https://github.com/ggml-org/whisper.cpp) (MIT, built by `build-parakeet.sh`), and its model is NVIDIA's
[Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) (CC BY 4.0) as converted by ggml-org.
