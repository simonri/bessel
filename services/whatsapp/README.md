# WhatsApp reader

Links to WhatsApp as a device of its own and passes the messages on to Bessel, where Claude can read and search them. It
only reads: it never sends a message or marks one as read, and a test holds the list of what it may ask of WhatsApp.

Calls are kept as messages in the same chat, such as `[voice call, 9 min]` or `[video call, not answered]`: who called,
when and how it ended, never what was said. Calls the user made come from the phone's call log, with how long they lasted.
Calls to the user aren't in it, so they are noted as they ring: they are missing from before the reader could do this and
possibly from while it was off, and often say only `answered`.

Reactions are kept with the message they are about: who, which emoji and when, and one that is taken back is removed. Those
from before the reader could do this only come when linking anew.

Users link it in the desktop app: Settings > Integrations > Add more > WhatsApp. The app bundles the program, installs it
as the systemd user service `bessel-whatsapp` and keeps it up to date. On a dev checkout, `make install` does the same.

It isn't made or approved by WhatsApp. When WhatsApp ends the link, the reader stops and says so instead of trying again.

Built on [whatsmeow](https://github.com/tulir/whatsmeow), which is under the Mozilla Public License 2.0; its source is at
that address, in the version `go.mod` names.
