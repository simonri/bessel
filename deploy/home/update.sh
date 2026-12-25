#!/usr/bin/env bash
# Fetches the images the last successful build published and starts them. This computer asks; nothing reaches in.
# A version that doesn't become healthy is replaced by the one before it, and isn't tried again.
source "$(dirname "$0")/lib.sh"

exec 9> "$STATE/lock"
flock -n 9 || exit 0

revision() { docker image inspect "$1" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}'; }
current() { sed -n "s/^$1=//p" "$RELEASE" 2>/dev/null || true; }
write_release() { printf 'API_TAG=%s\nWEB_TAG=%s\n' "$1" "$2" > "$RELEASE.new" && mv "$RELEASE.new" "$RELEASE"; }

for service in api web; do
  docker pull --quiet "ghcr.io/simonri/bessel-$service:latest" > /dev/null || { log "Could not reach the image registry"; exit 0; }
done
api="$(revision ghcr.io/simonri/bessel-api:latest)" web="$(revision ghcr.io/simonri/bessel-web:latest)"
[ -n "$api" ] && [ -n "$web" ] || fail "The published images don't say which version they are"
old_api="$(current API_TAG)" old_web="$(current WEB_TAG)"
if [ "$api $web" = "$old_api $old_web" ] || [ "$api $web" = "$(cat "$STATE/bad" 2>/dev/null)" ]; then exit 0; fi

log "Updating api ${old_api:0:7} -> ${api:0:7}, web ${old_web:0:7} -> ${web:0:7}"
for image in "bessel-api:$api" "bessel-web:$web"; do docker tag "ghcr.io/simonri/${image%%:*}:latest" "ghcr.io/simonri/$image"; done
write_release "$api" "$web"

start() { compose up -d --wait --wait-timeout 180; }
migrate() { [ "$api" = "$old_api" ] || compose run --rm --no-TTY api python db.py upgrade; }

if migrate && start; then
  rm -f "$STATE/bad"
  docker image prune -af --filter until=168h --filter "label=org.opencontainers.image.source=https://github.com/simonri/bessel" > /dev/null
  log "Running api ${api:0:7}, web ${web:0:7}"
  exit 0
fi

echo "$api $web" > "$STATE/bad"
[ -n "$old_api" ] || fail "The first start failed: see docker compose logs"
write_release "$old_api" "$old_web"
start || fail "Version ${api:0:7} failed, and so did going back to ${old_api:0:7}. Bessel is down"
fail "Version ${api:0:7} didn't start. Bessel runs on ${old_api:0:7} as before"
