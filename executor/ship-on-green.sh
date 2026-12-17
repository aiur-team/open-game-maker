#!/usr/bin/env bash
# Executor entry point for the single-PR core drain.
set -euo pipefail
root=$(dirname "$(dirname "$(readlink -f "$0")")")
exec node "$root/ops/executor/ship-on-green.ts" "${SHIP_LOG:-}"
