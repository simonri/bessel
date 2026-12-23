#!/usr/bin/env bash
# Runs the iOS tests on the simulator the snapshots are from, and leaves it on: starting it takes longer than the tests.
#
#   scripts/test.sh                                        everything
#   scripts/test.sh -skip-testing:BesselTests/SnapshotTests   what xcodebuild takes, it takes
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
mkdir -p build
# One at a time: two builds in the same folder fail each other.
if [ -z "${BESSEL_IOS_LOCKED:-}" ]; then
  BESSEL_IOS_LOCKED=1 exec lockf -k build/test.lock "$PWD/scripts/test.sh" "$@"
fi

ios="$(sed -n 's/.*recordedOn = "\(.*\)".*/\1/p' BesselTests/SnapshotTests.swift)"
simulator="$(xcrun simctl list devices available --json | python3 -c '
import json, sys
devices = json.load(sys.stdin)["devices"].get("com.apple.CoreSimulator.SimRuntime.iOS-" + sys.argv[1].replace(".", "-"), [])
print(next((d["udid"] for d in devices if d["name"] == "iPhone 17 Pro"), ""))' "$ios")"
if [ -z "$simulator" ]; then
  echo "No iPhone 17 Pro with iOS $ios here. Add one in Xcode: Window > Devices and Simulators." >&2
  exit 1
fi

xcodegen generate --quiet
xcrun simctl bootstatus "$simulator" -b > /dev/null &
boot=$!
log=build/test.log
code=0
xcodebuild build-for-testing -project Bessel.xcodeproj -scheme Bessel -destination "id=$simulator" -derivedDataPath build "$@" > "$log" 2>&1 || code=$?
wait "$boot"
if [ "$code" -eq 0 ]; then
  xcodebuild test-without-building -project Bessel.xcodeproj -scheme Bessel -destination "id=$simulator" -derivedDataPath build "$@" >> "$log" 2>&1 || code=$?
fi
grep -E 'error: ' "$log" | sort -u | head -40 || true
grep -E 'Executed [0-9]+ tests' "$log" | tail -1 || true
[ "$code" -eq 0 ] || echo "The whole log: apps/ios/$log" >&2
exit "$code"
