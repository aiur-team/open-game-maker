#!/usr/bin/env bash
# services/api/docker-start.sh (#3308): a database left in incoming/ replaces the current one before the API starts, with
# the old one's journal files out of the way; without one nothing moves.

set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
root=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export OGM_DATA_DIR=$scratch/data
mkdir "$scratch/bin"
# What only root and the image can do: note the call and leave the files alone.
for tool in chown setpriv; do
  printf '#!/bin/sh\nprintf "%%s %%s\\n" %s "$*" >> %q\n' "$tool" "$scratch/calls" > "$scratch/bin/$tool"
  chmod +x "$scratch/bin/$tool"
done
start() {
  : > "$scratch/calls"
  PATH=$scratch/bin:$PATH sh "$root/services/api/docker-start.sh" > "$scratch/out"
}

start
assert_eq "chown -R node:node $OGM_DATA_DIR
setpriv --reuid=node --regid=node --init-groups node dist/main.js" "$(cat "$scratch/calls")" 'hands /data over, then starts'

for file in ogm.sqlite3 ogm.sqlite3-wal ogm.sqlite3-shm ogm-api.vapid.json; do echo old > "$OGM_DATA_DIR/$file"; done
start
assert_eq old "$(cat "$OGM_DATA_DIR/ogm.sqlite3")" 'nothing moves without an incoming database'

mkdir "$OGM_DATA_DIR/incoming"
echo new > "$OGM_DATA_DIR/incoming/ogm.sqlite3"
start
assert_eq new "$(cat "$OGM_DATA_DIR/ogm.sqlite3")" 'the incoming database is live'
assert_eq 600 "$(stat -c %a "$OGM_DATA_DIR/ogm.sqlite3")" 'and private'
[[ ! -e $OGM_DATA_DIR/ogm.sqlite3-wal && ! -e $OGM_DATA_DIR/ogm.sqlite3-shm ]] || fail "the old database's journal stayed"
assert_eq 'ogm.sqlite3
ogm.sqlite3-shm
ogm.sqlite3-wal' "$(ls "$OGM_DATA_DIR"/replaced-*)" 'the old files are kept together'
assert_eq old "$(cat "$OGM_DATA_DIR/ogm-api.vapid.json")" 'other files stay'
assert_grep '"event":"database_replaced"' "$scratch/out"
start
assert_eq new "$(cat "$OGM_DATA_DIR/ogm.sqlite3")" 'the next start keeps it'
echo 'api-docker-start: ok'
