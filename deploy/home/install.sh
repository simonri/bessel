#!/usr/bin/env bash
# Copies these files out of the repository, so an edit in progress never runs, and sets them to run on their own.
# Run again after changing any of them.
set -euo pipefail

SOURCE="$(cd "$(dirname "$0")" && pwd)"
TARGET="$HOME/.local/share/bessel/home"
UNITS="$HOME/.config/systemd/user"
CONFIG="${BESSEL_HOME_CONFIG:-$HOME/.config/bessel/home}"

[ -f "$CONFIG/home.env" ] || { echo "Missing $CONFIG/home.env (see README.md)" >&2; exit 1; }
[ "$(stat -c %a "$CONFIG/home.env")" = 600 ] || { echo "$CONFIG/home.env must be readable by you only (chmod 600)" >&2; exit 1; }

mkdir -p "$TARGET" "$UNITS"
# Written in place: the running proxy has the file itself mounted, and would keep reading a replaced one.
for file in compose.yml Caddyfile lib.sh update.sh backup.sh check-restore.sh start.sh; do cat "$SOURCE/$file" > "$TARGET/$file"; done
chmod 755 "$TARGET"/*.sh
cp "$SOURCE"/systemd/* "$UNITS/"
systemctl --user daemon-reload
systemctl --user enable bessel-home.service
if [ -e "$CONFIG/live" ]; then
  systemctl --user enable --now bessel-home-update.timer bessel-home-backup.timer bessel-home-check-restore.timer
fi
[ "$(loginctl show-user "$USER" -p Linger --value)" = yes ] || echo "Run 'loginctl enable-linger' or Bessel waits for you to log in after a restart."
echo "Installed in $TARGET"
