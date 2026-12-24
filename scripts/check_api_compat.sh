#!/usr/bin/env bash
# Fails when the API spec breaks clients built against the spec at a base commit.
#
# Old desktop builds bundle an older web app and the iOS app has its own models,
# so a removed field or a newly required input breaks installs that can't update
# in step with the server. A commit between the base and HEAD carrying a
# `Breaking-API: <reason>` trailer lets an intended break through.
#
# Usage: scripts/check_api_compat.sh [base-ref]
#
# Without a base it compares with what is deployed, not with the last push: a push that was stopped never reached
# anyone, and comparing the next one with it would let its break through. An older commit than the deployed one is a
# rollback, which goes back to an API those clients already knew.
set -euo pipefail

OASDIFF_IMAGE="tufin/oasdiff:v1.34.0"
SPEC="services/api/openapi.json"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

last_deployed() {
  local gh id sha
  gh="$(command -v /usr/bin/gh || command -v gh)"
  cd "$ROOT"
  "$gh" api "repos/{owner}/{repo}/deployments?environment=production&per_page=50" --jq '.[] | "\(.id) \(.sha)"' |
    while read -r id sha; do
      if [ "$("$gh" api "repos/{owner}/{repo}/deployments/$id/statuses" --jq '.[0].state')" = success ]; then
        echo "$sha"
        break
      fi
    done
}

BASE="${1:-}"
if [ -z "$BASE" ]; then
  BASE="$(last_deployed)"
  if [ -z "$BASE" ] || ! git -C "$ROOT" cat-file -e "$BASE^{commit}"; then
    echo "::error::Couldn't tell which version is deployed, so this one can't be compared with it." >&2
    exit 1
  fi
  if ! git -C "$ROOT" merge-base --is-ancestor "$BASE" HEAD; then
    echo "${BASE:0:7} is deployed and isn't part of this version: a rollback, nothing to compare."
    exit 0
  fi
  echo "Comparing with ${BASE:0:7}, which is deployed."
fi

if ! git -C "$ROOT" cat-file -e "$BASE:$SPEC" 2>/dev/null; then
  echo "No spec at $BASE to compare against."
  exit 0
fi

specs="$(mktemp -d)"
trap 'rm -rf "$specs"' EXIT
git -C "$ROOT" show "$BASE:$SPEC" > "$specs/base.json"
cp "$ROOT/$SPEC" "$specs/head.json"

allowed="$(git -C "$ROOT" log --format=%B "$BASE..HEAD" | grep -m1 '^Breaking-API:' || true)"
fail_on=(--fail-on ERR)
if [ -n "$allowed" ]; then
  echo "Breaking changes are allowed by a commit trailer: $allowed"
  fail_on=()
fi

if docker run --rm -v "$specs:/specs:ro" "$OASDIFF_IMAGE" breaking /specs/base.json /specs/head.json "${fail_on[@]}"; then
  if [ -z "$allowed" ]; then
    echo "No change that breaks existing clients."
  fi
else
  echo "::error::This API change breaks clients already installed (old desktop builds, the iOS app). Make it backward compatible, or add a 'Breaking-API: <reason>' trailer to the commit." >&2
  exit 1
fi
