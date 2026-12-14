#!/usr/bin/env bash
# The browser CI path filter (#2220) must cover every package with browser tests and its workspace dependencies, so a
# PR that changes only one of them runs its browser suite instead of merging untested.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
paths=$(node "$root/.github/scripts/browser-paths.mjs" "$root")
fail=0
expect() { grep -qxF "$1" <<< "$paths" || { echo "missing browser path: $1" >&2; fail=1; }; }
refuse() { ! grep -qxF "$1" <<< "$paths" || { echo "unexpected browser path: $1" >&2; fail=1; }; }
# Every workspace package that declares test:browser.
while IFS= read -r manifest; do
  expect "$(dirname "${manifest#"$root"/}")/"
done < <(grep -lF '"test:browser"' "$root"/{apps,packages,packages/pack-adapters,services,skills,templates,tools,games/samplers}/*/package.json 2>/dev/null)
expect packages/host/
expect packages/gm-cli/
expect packages/iframe-bridge/ # @gm/host depends on it
expect services/api/ # the web system tests start the API from source
expect scripts/test/ # shared setup for the API and gm-cli browser test suites
expect pnpm-lock.yaml
expect .github/workflows/
refuse packages/handheld-runtime/ # no browser tests, and no browser suite depends on it
exit $fail
