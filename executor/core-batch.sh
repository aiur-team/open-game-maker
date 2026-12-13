#!/usr/bin/env bash
# Executor entry point for the core merge timer.
set -euo pipefail
if [[ -n ${CORE_BATCH_CHECKOUT:-} ]]; then
  root=$CORE_BATCH_CHECKOUT
else
  root=$(dirname "$(dirname "$(readlink -f "$0")")")
fi
exec node "$root/ops/executor/core-batch.ts" "$@"
