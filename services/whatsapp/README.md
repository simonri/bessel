# WhatsApp reader

Links to WhatsApp as a device of its own and passes the messages on to Bessel, where Claude can read and search them. It
only reads: it never sends a message or marks one as read, and a test holds the list of calls it may make.

Users link it in the desktop app: Settings > Integrations > Add more > WhatsApp. The app bundles the program, installs it
as the systemd user service `bessel-whatsapp` and keeps it up to date. On a dev checkout, `make install` does the same.

It isn't made or approved by WhatsApp. When WhatsApp ends the link, the reader stops and says so instead of trying again.

Built on [whatsmeow](https://github.com/tulir/whatsmeow), which is under the Mozilla Public License 2.0; its source is at
that address, in the version `go.mod` names.
