#!/bin/sh
# Runs the screenshot checks inside Playwright's Linux image, the same one CI uses, so the
# pictures match whatever machine takes them. Build the app first (npm run build).
# Extra arguments go to Playwright, such as --update-snapshots or a test name.
set -eu
cd "$(dirname "$0")/.."
version=$(node -p "require('@playwright/test/package.json').version")
exec docker run --rm --network host --ipc host \
  --user "$(id -u):$(id -g)" -e HOME=/tmp -e CI="${CI:-}" \
  -v "$PWD:/work" -w /work \
  "mcr.microsoft.com/playwright:v$version-noble" \
  npx playwright test -c playwright.visual.config.mjs "$@"
