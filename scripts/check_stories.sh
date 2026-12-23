#!/usr/bin/env bash
# Runs the stories in a real browser at every width: those that reach the given files (relative to apps/web), or all.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../apps/web"
# Does nothing when the browser this Playwright version wants is already there.
node_modules/.bin/playwright install chromium-headless-shell

args=(run)
[ "$#" -eq 0 ] || args=(related --run --passWithNoTests "$@")
node_modules/.bin/vitest "${args[@]}" --config vitest.stories.config.ts
