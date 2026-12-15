#!/usr/bin/env bash
# ogm-qa-test-games against a fake API (#2950): it fails when an admin's list names a game flagged as a test game, and
# when a list cannot be read, so a signed-out session never reads as a clean one.

set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
server=
trap '[[ -n $server ]] && kill "$server"; rm -rf -- "$scratch"' EXIT
check=$repo/ops/bin/ogm-qa-test-games

export OGM_ENV_DIR=$scratch/env
mkdir -p "$OGM_ENV_DIR" "$scratch/site/api/v1/admin"
printf 'OGM_QA_SESSION_COOKIE_NAME=s\nOGM_QA_SESSION_COOKIE=c1\n' > "$OGM_ENV_DIR/qa-health-admin.env"
python3 - "$scratch/ogm.sqlite3" << 'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1])
c.execute('create table games (id text, test integer)')
c.executemany('insert into games values (?, ?)', [('g_real', 0), ('g_test', 1)])
c.commit()
PY

port=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
python3 -m http.server "$port" --bind 127.0.0.1 --directory "$scratch/site" > /dev/null 2>&1 &
server=$!
for _ in {1..50}; do (: > "/dev/tcp/127.0.0.1/$port") 2> /dev/null && break; read -rt 0.1 <> <(:) || true; done

run() {
  rc=0
  "$check" --api "http://127.0.0.1:$port" --db "$scratch/ogm.sqlite3" > "$scratch/out" 2>&1 || rc=$?
}
list() { printf '{"games":[{"id":"%s"}]}' "$2" > "$scratch/site/api/v1/$1"; }

# `games` is a file and `admin/games` sits in its own folder, so both paths can be served.
list games g_real
list admin/games g_real
run
assert_eq 0 "$rc" 'clean lists pass'

list admin/games g_test
run
assert_eq 1 "$rc" 'a listed test game fails'
assert_grep '/api/v1/admin/games: lists test games g_test' "$scratch/out"

rm "$scratch/site/api/v1/games"
list admin/games g_real
run
assert_eq 1 "$rc" 'an unreadable list fails'

echo 'qa-test-games: ok'
