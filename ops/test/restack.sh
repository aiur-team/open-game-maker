#!/usr/bin/env bash
set -euo pipefail
root=$(dirname "$(dirname "$(dirname "$(readlink -f "$0")")")")
node --test "$root/ops/test/restack.test.mjs" "$root/ops/test/restack-discovery.test.mjs" "$root/ops/test/restack-git.test.mjs" "$root/ops/test/restack-recovery.test.mjs" "$root/ops/test/restack-backoff.test.mjs"
