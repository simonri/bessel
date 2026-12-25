#!/usr/bin/env bash
# Restores the latest backup from off this computer into a throwaway database, to know that it works.
source "$(dirname "$0")/lib.sh"

NAME=bessel-home-restore-test
WORK="$STATE/restore-test"
cleanup() { docker rm -f "$NAME" > /dev/null 2>&1 || true; docker run --rm -v "$STATE:/state" --entrypoint rm "$RESTIC_IMAGE" -rf /state/restore-test || true; }
trap cleanup EXIT
cleanup

restic check --quiet || fail "Restore test: the backup is damaged or can't be reached"
restic restore latest --quiet --target "$WORK" || fail "Restore test: the backup could not be fetched"
docker run --rm -v "$STATE:/state" --entrypoint chown "$RESTIC_IMAGE" -R "$(id -u):$(id -g)" /state/restore-test
DIR="$WORK$STATE/backup"
[ -n "$(find "$DIR/bessel.dump" -mtime -3)" ] || fail "Restore test: the newest backup is more than two days old"
[ "$(tar -tf "$DIR/files.tar" | wc -l)" -gt 0 ] || fail "Restore test: there are no uploaded files in the backup"
cmp -s "$DIR/home.env" "$BESSEL_HOME_CONFIG/home.env" || fail "Restore test: the settings in the backup are not today's"

user="$(setting BESSEL_POSTGRES_USER)" db="$(setting BESSEL_POSTGRES_DB)"
docker run -d --name "$NAME" --network none --memory 1g -e POSTGRES_PASSWORD=x -e "POSTGRES_USER=$user" -e "POSTGRES_DB=$db" postgres:16-alpine > /dev/null
for _ in $(seq 60); do docker exec "$NAME" pg_isready -q -h 127.0.0.1 -U "$user" -d "$db" && break; sleep 1; done
docker exec -i "$NAME" pg_restore -U "$user" -d "$db" --no-owner --exit-on-error < "$DIR/bessel.dump" || fail "Restore test: the database can't be restored"

for table in transactions tasks memory_events activity_events; do
  query="select count(*) from $table"
  restored="$(docker exec "$NAME" psql -U "$user" -d "$db" -Atc "$query")"
  live="$(compose exec -T postgres psql -U "$user" -d "$db" -Atc "$query")"
  [ "$restored" -gt 0 ] && [ "$restored" -ge $((live * 9 / 10)) ] || fail "Restore test: $table has $restored rows, Bessel has $live"
done
log "The backup can be restored"
