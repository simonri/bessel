#!/usr/bin/env bash
# Starts what was last running; asking Docker also starts Docker itself after a restart of the computer.
source "$(dirname "$0")/lib.sh"
[ -s "$RELEASE" ] || exec "$HERE/update.sh"
compose up -d --wait --wait-timeout 300 || fail "Bessel didn't start: see docker compose logs"
