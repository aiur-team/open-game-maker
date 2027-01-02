#!/usr/bin/env bash
set -euo pipefail
here=$(dirname -- "${BASH_SOURCE[0]}")
node --test "$here/blobs-online.test.ts" "$here/online-match-attack.test.ts"
