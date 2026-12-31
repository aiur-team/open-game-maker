#!/usr/bin/env bash
# ogm-purge step 2 on fixture workspaces: save-then-delete, failed copy keeps the folder, patches, dry run.
set -euo pipefail
node --test "$(dirname -- "${BASH_SOURCE[0]}")"/purge*.test.ts
