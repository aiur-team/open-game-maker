#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
node "$root/ops/test/fixtures/core-batch.mjs"
