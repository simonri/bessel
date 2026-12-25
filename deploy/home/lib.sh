# Shared by the scripts beside it.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export BESSEL_HOME_CONFIG="${BESSEL_HOME_CONFIG:-$HOME/.config/bessel/home}"
STATE="${BESSEL_HOME_STATE:-$HOME/.local/state/bessel-home}"
RELEASE="$STATE/release.env"
RESTIC_IMAGE=restic/restic:0.18.1
BESSEL_HOME_UID="$(id -u)"
export BESSEL_HOME_UID
umask 077
mkdir -p "$STATE"

compose() { docker compose --project-directory "$HERE" -f "$HERE/compose.yml" --env-file "$BESSEL_HOME_CONFIG/home.env" --env-file "$RELEASE" "$@"; }

# The worker and the tunnel run only once Bessel has moved here.
is_live() { [ -e "$BESSEL_HOME_CONFIG/live" ]; }
if is_live; then export COMPOSE_PROFILES=live; fi

setting() { sed -n "s/^$1=//p" "$BESSEL_HOME_CONFIG/home.env"; }

log() { echo "$*"; }

fail() {
  echo "FAILED: $*" >&2
  notify-send --urgency=critical "Bessel" "$*" 2>/dev/null || true
  exit 1
}

restic() {
  docker run --rm --hostname bessel-home --memory 1g --env-file "$BESSEL_HOME_CONFIG/backup.env" \
    -v bessel-home-restic-cache:/root/.cache/restic -v "$STATE:$STATE" "$RESTIC_IMAGE" "$@"
}
