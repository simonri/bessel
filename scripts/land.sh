#!/usr/bin/env bash
# Ships master: merges origin/master in, runs the full checks on what isn't pushed yet, pushes and waits for the
# deploy. Those checks are the only tests before production: CI runs on pull requests alone.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
GH="$(command -v /usr/bin/gh || command -v gh)"

if [ "$(git branch --show-current)" != master ]; then
  echo "Work lands from master. Merge this branch into it first." >&2
  exit 1
fi
if [ -n "$(git status --porcelain)" ]; then
  echo "Commit or discard your changes first:" >&2
  git status --short >&2
  exit 1
fi

step() { printf '\n== %s\n' "$*"; }

git fetch --quiet origin master
if ! git merge-base --is-ancestor origin/master HEAD; then
  step "Merging origin/master"
  if ! git merge --no-edit origin/master; then
    echo "Merge conflicts. Resolve them (regenerate clients with 'make clients' rather than merging them by hand;" >&2
    echo "point a new migration's down_revision at master's head), commit, and run scripts/land.sh again." >&2
    exit 1
  fi
fi
SHA="$(git rev-parse HEAD)"
if [ "$SHA" = "$(git rev-parse origin/master)" ]; then
  echo "Nothing to push."
  exit 0
fi

step "Full checks"
scripts/check.sh --full

BEFORE="$(git rev-parse origin/master)"
step "Pushing ${SHA:0:7} to master"
git push --quiet origin "$SHA:refs/heads/master"

DEPLOYED=()
while IFS= read -r path; do
  DEPLOYED+=(":(glob)$path")
done < <(sed -n '/^    paths:/,/^  [a-z]/s/^ *- "\(.*\)"$/\1/p' .github/workflows/deploy.yml)
if [ "${#DEPLOYED[@]}" -gt 0 ] && git diff --quiet "$BEFORE" "$SHA" -- "${DEPLOYED[@]}"; then
  echo "Pushed ${SHA:0:7}. Nothing it deploys changed."
  exit 0
fi

step "Waiting for the deploy of ${SHA:0:7}"
RUN=""
for _ in $(seq 100); do
  RUN="$("$GH" run list --workflow deploy.yml --commit "$SHA" --json databaseId --jq '.[0].databaseId // empty')"
  [ -n "$RUN" ] && break
  sleep 3
done
if [ -z "$RUN" ]; then
  echo "No deploy started for ${SHA:0:7} within five minutes, though it changes what is deployed." >&2
  exit 1
fi
if ! "$GH" run watch "$RUN" --exit-status > /dev/null; then
  echo "Deploy $RUN failed: $("$GH" run view "$RUN" --json url --jq .url)" >&2
  echo "Rerun it ('gh run rerun $RUN --failed') rather than fixing forward: a later push only deploys what it changed." >&2
  exit 1
fi
if [ ! -e "$HOME/.config/bessel/home/live" ]; then
  echo "Pushed ${SHA:0:7} and published. The computer Bessel runs on fetches it within a few minutes."
  exit 0
fi

step "Updating Bessel on this computer"
RELEASE="$HOME/.local/state/bessel-home/release.env"
for _ in 1 2; do
  systemctl --user start bessel-home-update.service || true
  if grep -q "=$SHA$" "$RELEASE"; then
    echo "Pushed ${SHA:0:7} and deployed."
    exit 0
  fi
done
if [ -n "$("$GH" run view "$RUN" --json jobs --jq '.jobs[] | select(.name == "Publish" and .conclusion == "skipped") | .name')" ]; then
  echo "Pushed ${SHA:0:7}. It built nothing new to run."
  exit 0
fi
echo "${SHA:0:7} was published but isn't what Bessel runs: journalctl --user -u bessel-home-update" >&2
exit 1
