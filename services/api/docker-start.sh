#!/bin/sh
# Starts the API in its container (Dockerfile). Railway mounts the /data volume owned by root, so this runs as root, hands
# the data to node, then runs the API as node.
set -eu
cd "$(dirname -- "$0")"
mkdir -p "$OGM_DATA_DIR"

# A database left in incoming/ replaces the current one here, the only moment when nothing has it open. Its -wal and -shm
# files go too: SQLite would apply an old one to the new database. The old files are kept beside it.
incoming=$OGM_DATA_DIR/incoming/ogm.sqlite3
if [ -f "$incoming" ]; then
  kept=$OGM_DATA_DIR/replaced-$(date -u +%Y%m%dT%H%M%SZ)
  mkdir "$kept"
  for file in ogm.sqlite3 ogm.sqlite3-wal ogm.sqlite3-shm; do
    [ ! -e "$OGM_DATA_DIR/$file" ] || mv -- "$OGM_DATA_DIR/$file" "$kept/"
  done
  chmod 0600 "$incoming"
  mv -- "$incoming" "$OGM_DATA_DIR/ogm.sqlite3"
  printf '{"service":"api","event":"database_replaced","kept":"%s"}\n' "$kept"
fi

chown -R node:node "$OGM_DATA_DIR"
exec setpriv --reuid=node --regid=node --init-groups node dist/main.js
