#!/usr/bin/env bash
# ogm-qa-game-boot against a local games host: a build whose entry script loads passes; a build carrying the
# c85b055b8 `.//a/` rewrite (in the page or a script), or whose script 404s, fails (#1197: every prod game stuck on its loading layer for a day).

set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
server=
export OGM_ENV_DIR=$scratch/env
mkdir -p "$OGM_ENV_DIR"
trap '[[ -n $server ]] && kill "$server"; rm -rf -- "$scratch"' EXIT
check=$repo/ops/bin/ogm-qa-game-boot
root=$scratch/root
page() {
  mkdir -p "$root/g/$1/$2"
  printf '<!doctype html><script type="module" crossorigin src="%s"></script>\n' "$3" > "$root/g/$1/$2/index.html"
}
mkdir -p "$root/a"
echo 'console.log(1)' > "$root/a/good.js"
page g_ok build_new /a/good.js
page g_ok build_old /a/missing.js

db=$scratch/ogm.sqlite3
python3 - "$db" << 'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1])
c.execute('create table games (id text, slug text, delisted_at text, visibility text, published_release_id text, release_state text default "released")')
c.execute('create table builds (id text, game_id text, status text, created_at text, artifact text default "present")')
c.execute('create table releases (id text, game_id text, build_id text, snapshot_id text)')
c.execute('create table override_snapshots (id text, game_id text, build_id text)')
c.executemany('insert into games (id, slug, delisted_at, visibility, published_release_id) values (?, ?, null, "listed", ?)', [('g_ok', 'ok', 'r_ok'), ('g_bad', 'bad', 'r_bad'), ('g_qa', 'qa-review', 'r_qa')])
c.executemany('insert into builds (id, game_id, status, created_at) values (?, ?, ?, ?)', [
  ('build_old', 'g_ok', 'tested', '2026-11-20'), ('build_new', 'g_ok', 'tested', '2026-11-21'),
  ('build_bad', 'g_bad', 'tested', '2026-11-21'), ('build_qa', 'g_qa', 'tested', '2026-11-21')])
c.executemany('insert into releases values (?, ?, ?, ?)', [('r_ok', 'g_ok', 'build_new', 's_ok'), ('r_bad', 'g_bad', 'build_bad', 's_bad'), ('r_qa', 'g_qa', 'build_qa', 's_qa')])
c.executemany('insert into override_snapshots values (?, ?, ?)', [('s_ok', 'g_ok', 'build_new'), ('s_bad', 'g_bad', 'build_bad'), ('s_qa', 'g_qa', 'build_qa')])
c.commit()
PY

port=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
python3 -m http.server --bind 127.0.0.1 --directory "$root" "$port" > /dev/null 2>&1 &
server=$!
for _ in $(seq 50); do curl -fs "http://127.0.0.1:$port/a/good.js" > /dev/null && break; sleep 0.1; done
origin=http://127.0.0.1:$port

# Only the latest tested build counts, and QA games are skipped: the good game passes alone.
page g_bad build_bad /a/good.js
"$check" --db "$db" --origin "$origin" > "$scratch/out"
assert_grep 'ok build_new: ok' "$scratch/out"
assert_not_grep 'qa-review' "$scratch/out"
assert_grep 'exit=0 qa-game-boot' "$scratch/out"

# The double-rewritten entry from c85b055b8 fails even before it is fetched.
page g_bad build_bad .//a/good.js
set +e
"$check" --db "$db" --origin "$origin" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a .//a/ entry fails'
assert_grep 'bad build_bad: broken reference .//a/good.js' "$scratch/out"

# An entry script that 404s fails.
page g_bad build_bad ./missing.js
set +e
"$check" --db "$db" --origin "$origin" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a missing entry fails'
assert_grep 'bad build_bad: ./missing.js 404' "$scratch/out"

# A script that loads but names its data as `assets//a/<hash>.json` (the second half of the rewrite bug) fails.
hash=$(printf 'x%.0s' {1..64} | tr x 0)
printf 'fetch(new URL("assets//a/%s.json", document.baseURI))\n' "$hash" > "$root/a/glued.js"
page g_bad build_bad /a/glued.js
set +e
"$check" --db "$db" --origin "$origin" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a script with a glued address fails'
assert_grep "bad build_bad: /a/glued.js holds broken reference assets//a/$hash.json" "$scratch/out"

# Private games host: public URLs 404; every loopback operator byte request needs a header.
kill "$server"
wait "$server" 2>/dev/null || true
cat > "$scratch/operator-server.py" <<'PY_SERVER'
import http.server, re, sys
from urllib.parse import urlsplit
root, port = sys.argv[1], int(sys.argv[2])
class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=root, **kwargs)
    def do_GET(self):
        path = urlsplit(self.path)
        match = re.fullmatch(r'/internal/operator/games/([^/]+)/builds/([^/]+)/files/(.+)', path.path)
        if not match or path.query:
            self.send_error(404)
            return
        if self.headers.get('x-ogm-internal') != 'test-token':
            self.send_error(401)
            return
        game, build, file = match.groups()
        root = f'/g/{game}/{build}/'
        if file == 'redirect.js':
            self.send_response(302)
            self.send_header('Location', path.path.removesuffix('redirect.js') + 'a/good.js')
            self.end_headers()
            return
        self.path = root + file
        return super().do_GET()
    def log_message(self, *args): pass
http.server.HTTPServer(('127.0.0.1', port), Handler).serve_forever()
PY_SERVER
# Scoped relative and shared-blob references both resolve inside the same build.
mkdir -p "$root/g/g_ok/build_new/a" "$root/g/g_bad/build_bad/a" "$scratch/env"
echo 'console.log(1)' > "$root/g/g_ok/build_new/a/good.js"
echo 'console.log(1)' > "$root/g/g_bad/build_bad/a/good.js"
hash=$(printf '0%.0s' {1..64})
cp "$root/g/g_ok/build_new/a/good.js" "$root/g/g_ok/build_new/a/$hash.js"
page g_ok build_new ./a/good.js
page g_bad build_bad ./a/good.js
printf 'OGM_API_PORT=%s\nOGM_INTERNAL_TOKEN=test-token\n' "$port" > "$scratch/env/api.env"
python3 "$scratch/operator-server.py" "$root" "$port" > /dev/null 2>&1 &
server=$!
for _ in $(seq 50); do curl -s "http://127.0.0.1:$port/" > /dev/null && break; sleep 0.1; done
page g_ok build_new "/a/$hash.js?cache=1"
OGM_ENV_DIR=$scratch/env "$check" --db "$db" --origin "$origin" > "$scratch/out"
assert_grep 'ok build_new: ok' "$scratch/out"
assert_grep 'bad build_bad: ok' "$scratch/out"
# The host's injected bootstrap alone must not count as a game entry script.
page g_bad build_bad ./__ogm_preview_bootstrap.js
echo 'console.log(1)' > "$root/g/g_bad/build_bad/__ogm_preview_bootstrap.js"
set +e
OGM_ENV_DIR=$scratch/env "$check" --db "$db" --origin "$origin" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a page with only the host bootstrap fails'
assert_grep 'bad build_bad: page has no script' "$scratch/out"
page g_bad build_bad ./a/good.js
rm "$root/g/g_bad/build_bad/a/good.js"
set +e
OGM_ENV_DIR=$scratch/env "$check" --db "$db" --origin "$origin" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a missing scoped script fails'
assert_grep 'bad build_bad: ./a/good.js 404' "$scratch/out"

page g_ok build_new ./redirect.js
page g_bad build_bad /g/g_ok/build_new/a/good.js
set +e
OGM_ENV_DIR=$scratch/env "$check" --db "$db" --origin "$origin" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a redirect or reference to another build fails'
assert_grep 'ok build_new: ./redirect.js 302' "$scratch/out"
assert_grep 'bad build_bad: reference outside this build /g/g_ok/build_new/a/good.js' "$scratch/out"
assert_not_grep 'test-token' "$scratch/out"

echo 'qa-game-boot: ok'
