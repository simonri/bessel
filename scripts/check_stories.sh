#!/usr/bin/env bash
# Runs the stories in a real browser at every width: those that reach the given files (relative to apps/web), or all.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../apps/web"
# Does nothing when the browser this Playwright version wants is already there.
node_modules/.bin/playwright install chromium-headless-shell

args=(run)
[ "$#" -eq 0 ] || args=(related --run --passWithNoTests "$@")

# Each width takes about 3 GB. Side by side only as far as the memory reaches, with room left for everything else.
at_once=3
if [ -r /proc/meminfo ]; then
  at_once=$(awk '/^MemAvailable/ { n = int($2 / 1048576 / 5); print (n < 1 ? 1 : (n > 3 ? 3 : n)) }' /proc/meminfo)
fi
# Inside check.sh's memory limit, only as many as fit there too.
if [ -n "${CHECK_CAPPED:-}" ]; then
  limit=$(cat "/sys/fs/cgroup$(cut -d: -f3 /proc/self/cgroup)/memory.max" 2> /dev/null || echo max)
  if [ "$limit" != max ]; then
    fits=$((limit / 1073741824 / 4))
    [ "$fits" -ge 1 ] || fits=1
    [ "$at_once" -le "$fits" ] || at_once=$fits
  fi
fi
widths="$(sed -n 's/.*WIDTHS = \[\(.*\)\].*/\1/p' .storybook/widths.ts | tr -d ' ')"
[ -n "$widths" ] || { echo "No widths found in .storybook/widths.ts" >&2; exit 1; }
echo "Widths $widths, $at_once at once"
printf '%s' "$widths" | tr ',' '\0' | xargs -0 -P "$at_once" -I WIDTH \
  node_modules/.bin/vitest "${args[@]}" --config vitest.stories.config.ts --project "WIDTH px"
