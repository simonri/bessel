#!/usr/bin/env bash
# Checks what this branch changed since it left master: lint, format and types on the changed files, and a single
# Alembic head. Fast enough to run on every stop (the Stop hook does), so no test suites unless --full.
#
#   scripts/check.sh           lint, format, types, migrations
#   scripts/check.sh --full    also the affected tests and, when the API changed, the generated clients
#   scripts/check.sh --hook    as the Stop hook runs it: missing dependencies skip a check instead of failing it
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

FULL=false
HOOK=false
for arg in "$@"; do
  case "$arg" in
    --full) FULL=true ;;
    --hook) HOOK=true ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

# A check that takes too much memory is stopped by itself, instead of taking the whole computer with it.
if $FULL && [ -z "${CHECK_CAPPED:-}" ] && systemd-run --user --scope --quiet true 2> /dev/null; then
  exec env CHECK_CAPPED=1 systemd-run --user --scope --quiet -p MemoryMax=30% -p MemorySwapMax=0 "$ROOT/scripts/check.sh" "$@"
fi

BASE="$(git merge-base HEAD origin/master 2>/dev/null || git rev-parse HEAD)"
# macOS comes with bash 3.2: no mapfile, and "${empty[@]}" counts as unset there.
read_lines() {
  local line
  eval "$1=()"
  while IFS= read -r line; do
    eval "$1+=(\"\$line\")"
  done
}

read_lines CHANGED < <(
  {
    git diff --name-only --diff-filter=ACMR "$BASE"
    git ls-files --others --exclude-standard
  } | sort -u
)

failed=()
skipped=()

# Checks run side by side, and what they said is shown one check at a time.
LOGS="$(mktemp -d)"
trap 'rm -rf "$LOGS"' EXIT
trap 'kill "${pids[@]}" 2> /dev/null; exit 130' INT TERM
names=()
pids=()

run() {
  local log="$LOGS/${#pids[@]}"
  names+=("$1")
  shift
  { SECONDS=0; "$@"; echo "$? $SECONDS" > "$log.result"; } > "$log" 2>&1 &
  pids+=($!)
}

finish() {
  local i code seconds
  for i in "${!pids[@]}"; do
    wait "${pids[$i]}"
    code=1 seconds="?"
    [ -f "$LOGS/$i.result" ] && read -r code seconds < "$LOGS/$i.result"
    echo "── ${names[$i]} ($seconds s)"
    cat "$LOGS/$i"
    [ "$code" -eq 0 ] || failed+=("${names[$i]}")
  done
  names=()
  pids=()
}

has() {
  local pattern="$1" file
  for file in "${CHANGED[@]}"; do
    [[ "$file" =~ $pattern ]] && [ -e "$file" ] && return 0
  done
  return 1
}

matching() {
  local pattern="$1" strip="${2:-}" file
  for file in "${CHANGED[@]}"; do
    [[ "$file" =~ $pattern ]] && [ -e "$file" ] && echo "${file#"$strip"}"
  done
}

need_node() {
  if [ -x node_modules/.bin/biome ]; then
    return 0
  fi
  if $HOOK; then
    skipped+=("$1 (no node_modules: run scripts/worktree-setup.sh)")
    return 1
  fi
  echo "No node_modules here. Run scripts/worktree-setup.sh first." >&2
  failed+=("$1")
  return 1
}

if [ "${#CHANGED[@]}" -eq 0 ]; then
  echo "Nothing changed since master."
  exit 0
fi

# Python
if has '^services/api/.*\.py$'; then
  read_lines PY < <(matching '^services/api/.*\.py$' services/api/)
  run "ruff check" bash -c 'cd services/api && uv run --quiet ruff check "$@"' _ "${PY[@]}"
  run "ruff format" bash -c 'cd services/api && uv run --quiet ruff format --check "$@"' _ "${PY[@]}"
fi

if has '^\.claude/hooks/'; then
  run "hooks" python3 .claude/hooks/test_hooks.py
fi

if has '^services/api/migrations/'; then
  run "one alembic head" bash -c '
    cd services/api
    heads=$(uv run --quiet alembic heads)
    if [ "$(printf "%s\n" "$heads" | grep -c .)" -ne 1 ]; then
      printf "More than one Alembic head:\n%s\nPoint your migration'"'"'s down_revision at master'"'"'s head.\n" "$heads" >&2
      exit 1
    fi'
fi

# TypeScript and friends
if has '\.(ts|tsx|js|jsx|mjs|cjs|json|jsonc|css)$' && need_node biome; then
  read_lines JS < <(matching '\.(ts|tsx|js|jsx|mjs|cjs|json|jsonc|css)$')
  run "biome" node_modules/.bin/biome check --no-errors-on-unmatched "${JS[@]}"
fi

if has '^(apps/web|packages)/.*\.(ts|tsx)$' && need_node "web types"; then
  run "web types" bash -c 'cd apps/web && node_modules/.bin/tsc --noEmit'
fi

if has '^apps/desktop/.*\.ts$' && need_node "desktop types"; then
  run "desktop types" bash -c 'cd apps/desktop && node_modules/.bin/tsc --noEmit'
fi

# The heavy ones take turns: together they pass the memory limit above.
if $FULL; then
  if has '^services/api/'; then
    # As CI does: master can carry a lint error the changed files don't show.
    run "ruff, whole API" bash -c 'cd services/api && uv run --quiet ruff check . && uv run --quiet ruff format --check .'
    finish
    run "api tests" bash -c 'cd services/api && BESSEL_ENV=testing uv run --quiet python -m pytest . -q -n auto --maxprocesses=6 -p no:cacheprovider'
  fi
  if has '^services/api/openapi\.json$'; then
    if docker info > /dev/null 2>&1; then
      run "installed apps still work with the API" scripts/check_api_compat.sh
    else
      skipped+=("installed apps still work with the API (needs Docker; the deploy checks it)")
    fi
  fi
  finish
  if has '^(apps/web|packages)/' && need_node "web tests"; then
    read_lines WEB < <(matching '^(apps/web|packages)/.*\.(ts|tsx)$')
    WEB=(${WEB[@]+"${WEB[@]/#/../../}"})
    # These two read the source files instead of importing them, so nothing is "related" to them.
    run "web tests" bash -c 'cd apps/web && node_modules/.bin/vitest related --run --passWithNoTests src/design-system.test.ts src/story-coverage.test.ts "$@"' _ ${WEB[@]+"${WEB[@]}"}
  fi
  finish
  # Styles, packages and Storybook's own setup reach every story without being imported by one.
  ALL_STORIES='^((apps/web|packages)/.*\.css|apps/web/(\.storybook/.*|vitest\.stories\.config\.ts|package\.json)|packages/ui/package\.json|pnpm-lock\.yaml)$'
  if has "$ALL_STORIES" && need_node "stories"; then
    run "stories, all" scripts/check_stories.sh
  elif has '^(apps/web|packages)/.*\.(ts|tsx)$' && need_node "stories"; then
    run "stories" scripts/check_stories.sh "${WEB[@]}"
  fi
  finish
  if has '^apps/desktop/' && need_node "desktop tests"; then
    run "desktop tests" bash -c 'cd apps/desktop && ../../node_modules/.bin/vp test run --testTimeout=60000'
  fi
  if has '^apps/ios/.*\.(swift|png|yml|xcconfig)$|^apps/ios/scripts/test\.sh$'; then
    # CI has another iOS version, so the snapshots are only compared here.
    if command -v xcodebuild > /dev/null; then
      run "iOS tests" apps/ios/scripts/test.sh
    else
      skipped+=("iOS tests (needs a Mac with Xcode)")
    fi
  fi
fi

finish

# After the rest: it writes the client anew, which the web checks read.
if $FULL; then
  if has '^(services/api/src|scripts/generate_)' && need_node "generated clients"; then
    run "generated clients" scripts/check_clients.sh
  fi
  finish
fi

echo
for name in ${skipped[@]+"${skipped[@]}"}; do
  echo "skipped: $name"
done
if [ "${#failed[@]}" -gt 0 ]; then
  echo "FAILED: ${failed[*]}" >&2
  exit 1
fi
echo "All checks passed."
