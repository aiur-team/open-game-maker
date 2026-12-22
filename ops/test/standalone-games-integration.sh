#!/usr/bin/env bash
set -euo pipefail
root=$(dirname -- "$(dirname -- "$(dirname -- "$(realpath -- "$0")")")")
node --test "$root/ops/test/standalone-games.test.mjs" "$root/ops/test/standalone-real-root.test.mjs" "$root/ops/test/standalone-sandbox.test.mjs" "$root/ops/test/standalone-lock.test.mjs"
