#!/usr/bin/env bash
# The database, the uploaded files and this computer's settings, encrypted and sent off the computer.
source "$(dirname "$0")/lib.sh"

OUT="$STATE/backup"
mkdir -p "$OUT"

compose exec -T postgres pg_dump -Fc -U "$(setting BESSEL_POSTGRES_USER)" "$(setting BESSEL_POSTGRES_DB)" > "$OUT/bessel.dump.new" || fail "Backup: the database could not be copied"
compose exec -T postgres pg_restore --list < "$OUT/bessel.dump.new" > /dev/null || fail "Backup: the database copy can't be read"
mv "$OUT/bessel.dump.new" "$OUT/bessel.dump"

compose exec -T api python -m api.common.file_export > "$OUT/files.tar.new" || fail "Backup: the uploaded files could not be copied"
tar -tf "$OUT/files.tar.new" > /dev/null || fail "Backup: the copy of the uploaded files can't be read"
mv "$OUT/files.tar.new" "$OUT/files.tar"

# Without the encryption key in here, the bank and Google connections in the database can't be read.
cp "$BESSEL_HOME_CONFIG/home.env" "$OUT/home.env"
if [ -d "$BESSEL_HOME_CONFIG/tunnel" ]; then mkdir -p "$OUT/tunnel"; cp "$BESSEL_HOME_CONFIG"/tunnel/* "$OUT/tunnel/"; fi

restic backup --quiet "$OUT" || fail "Backup: could not be sent"
restic forget --quiet --keep-daily 14 --keep-weekly 8 --keep-monthly 12 --prune || fail "Backup: old copies could not be cleared"
date -Is > "$STATE/last-backup"
log "Backed up: $(du -sh "$OUT" | cut -f1)"
