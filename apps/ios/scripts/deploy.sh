#!/usr/bin/env bash
# Build and install Bessel on the iPhone (both dev and prod apps by default).
# keep_current.py runs it for the prod app whenever that needs it, one step at
# a time: `deploy.sh build`, `deploy.sh install`.
#
# Requirements: Apple ID signed into Xcode (Settings > Accounts), iPhone paired
# once via Xcode and on USB or the same Wi-Fi, Developer Mode enabled on device.
set -euo pipefail

# launchd and SSH start with a PATH that lacks Homebrew, where xcodegen is.
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

# devicectl replaces non-ASCII device-name characters (e.g. the apostrophe in
# "Simon's iPhone") with "?" under a non-UTF-8 locale — which is launchd's
# default environment — breaking the name match below.
export LANG="${LANG:-en_US.UTF-8}"
export LC_ALL="${LC_ALL:-en_US.UTF-8}"

DEVICE_NAME=${DEVICE_NAME:-"Simon’s iPhone"}
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

notify_failure() {
  osascript -e 'display notification "The iPhone app could not be updated. Xcode may need you to sign in again." with title "Bessel"' || true
}
STEP=${1:-all}
[[ $STEP != all ]] || trap notify_failure ERR

# Both dev and prod are direct-installed and share this same refresh job;
# CONFIGS="Debug" or CONFIGS="Release" ./deploy.sh to do just one.
CONFIGS=${CONFIGS:-"Debug Release"}

# Shown in the app's Profile, so you can tell which build is on the phone.
MARKETING_VERSION=$(git describe --tags --abbrev=0 2>/dev/null | sed 's/^v//')
CURRENT_PROJECT_VERSION=$(git rev-list --count HEAD)

build() {
  xcodegen generate
  # For any iPhone: aiming at this one would need it to be unlocked all the while.
  for CONFIG in $CONFIGS; do
    xcodebuild \
      -project Bessel.xcodeproj \
      -scheme Bessel \
      -configuration "$CONFIG" \
      -destination "generic/platform=iOS" \
      -derivedDataPath build \
      -allowProvisioningUpdates \
      ${MARKETING_VERSION:+MARKETING_VERSION="$MARKETING_VERSION"} \
      CURRENT_PROJECT_VERSION="$CURRENT_PROJECT_VERSION" \
      build
  done
}

[[ $STEP == install ]] || build
[[ $STEP != build ]] || exit 0

DEVICE_ID=$(xcrun devicectl list devices --hide-headers 2>/dev/null \
  | grep -F "$DEVICE_NAME" | grep -oE '[0-9A-F]{8}-([0-9A-F]{4}-){3}[0-9A-F]{12}' | head -1)
if [[ -z "$DEVICE_ID" ]]; then
  echo "Device '$DEVICE_NAME' not found — is it on the same network?" >&2
  exit 1
fi

for CONFIG in $CONFIGS; do
  xcrun devicectl device install app --device "$DEVICE_ID" \
    "build/Build/Products/$CONFIG-iphoneos/Bessel.app"
done

echo "Installed [$CONFIGS] on $DEVICE_NAME ($(date))"
