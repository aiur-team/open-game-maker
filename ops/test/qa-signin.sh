#!/usr/bin/env bash
# ogm-qa-signin against a fake app: it asks for a magic link, reads it from the admin inbox (mail_outbox), opens it,
# and saves a 600 storage state that carries the session cookie. The allow list is the account (core#2272): no member
# invitation, family members call or me.family. Without a QA address or a database it stops with 65 before touching anything.

set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
server_pid=
trap '[[ -n $server_pid ]] && kill $server_pid 2> /dev/null; rm -rf -- "$scratch"' EXIT

# Playwright finds its browsers under HOME, which the test moves.
export PLAYWRIGHT_BROWSERS_PATH=${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}
export HOME=$scratch/home
export OGM_ENV_DIR=$HOME/.config/ogm/env
mkdir -p "$OGM_ENV_DIR" "$scratch/data"
signin=$repo/ops/bin/ogm-qa-signin

# No QA address: a usage stop, no state written.
printf 'OGM_APP_ORIGIN=http://127.0.0.1:1\nOGM_DATA_DIR=%s\n' "$scratch/data" > "$OGM_ENV_DIR/api.env"
set +e
"$signin" > /dev/null 2> "$scratch/err"
rc=$?
set -e
assert_eq 65 "$rc" 'no QA address exits 65'
assert_grep 'no QA address' "$scratch/err"

# No database: same stop.
printf 'OGM_QA_EMAILS=QA@example.com,other@example.com\n' >> "$OGM_ENV_DIR/api.env"
set +e
"$signin" > /dev/null 2> "$scratch/err"
rc=$?
set -e
assert_eq 65 "$rc" 'no database exits 65'
assert_grep 'no database' "$scratch/err"
[[ ! -e $HOME/.config/ogm/qa/storage.json ]] || fail 'a refused run wrote a storage state'

if ! node -e "require('$repo/packages/gm-verify/node_modules/playwright').chromium.executablePath()" > /dev/null 2>&1 ||
  [[ ! -x $(node -p "require('$repo/packages/gm-verify/node_modules/playwright').chromium.executablePath()") ]]; then
  printf 'qa-signin: SKIP the signed-in run: no Playwright Chromium (pnpm --dir packages/gm-verify exec playwright install chromium)\n'
  exit 0
fi

# The fake app: the magic-link request writes the link into mail_outbox, the
# link sets the session cookie and /api/v1/me answers with the account type. A family or invitation call is a 410.
cat > "$scratch/server.mjs" << 'SERVER'
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';

const [repo, dbPath, portFile, logFile] = process.argv.slice(2);
const Database = createRequire(`${repo}/packages/db/package.json`)('better-sqlite3');
const db = new Database(dbPath);
db.exec('CREATE TABLE mail_outbox (id TEXT, "to" TEXT, subject TEXT, text TEXT, html TEXT, created_at TEXT, opened_at TEXT); CREATE TABLE allowed_users (email TEXT PRIMARY KEY, added_by TEXT, added_at TEXT)');
const mail = (to, text, at = new Date().toISOString()) =>
  db.prepare('INSERT INTO mail_outbox VALUES (?, ?, ?, ?, NULL, ?, NULL)').run(`m_${Math.random()}`, to, 's', text, at);
let dropMail = false;
let dropResponse = false;
let legacySpotlight = false;
const log = [];
const server = createServer((req, res) => {
  const origin = `http://127.0.0.1:${server.address().port}`;
  const signedIn = (req.headers.cookie ?? '').includes('better-auth.session_token=qa-session');
  log.push(`${req.method} ${req.url.split('?')[0]}`);
  writeFileSync(logFile, log.join('\n') + '\n');
  if (req.url === '/fail-response-once') {
    dropResponse = true; res.writeHead(204).end();
  } else if (req.url === '/fail-mail-once') {
    dropMail = true; res.writeHead(204).end();
  } else if (req.url === '/legacy-spotlight') {
    legacySpotlight = true; res.writeHead(204).end();
  } else if (req.url.startsWith('/api/v1/families') || req.url.startsWith('/api/v1/invites') || req.url.startsWith('/api/v1/admin/members')) {
    res.writeHead(410).end();
  } else if (req.method === 'DELETE' && req.url === '/api/v1/admin/users/qa%40example.com') {
    db.prepare('DELETE FROM allowed_users WHERE email = ?').run('qa@example.com');
    res.writeHead(204).end();
  } else if (req.url === '/api/v1/me' && (req.headers.cookie ?? '').includes('admin=1')) {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ user: { id: 'admin' }, platformRole: 'admin', capability: 'creator' }));
  } else if (req.url === '/admin/users') {
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<h2>Users</h2><form><label>Email<input required type="email"></label><label>Role<select><option value="player">Player</option></select></label><button>Add user</button></form><script>document.querySelector('form').onsubmit = async (event) => { event.preventDefault(); await fetch('/api/v1/admin/users', { method: 'POST' }); };</script>`);
  } else if (req.method === 'POST' && req.url === '/api/v1/admin/users') {
    if (db.prepare('SELECT email FROM allowed_users WHERE email = ?').get('qa@example.com')) { res.writeHead(409).end(); return; }
    db.prepare('INSERT INTO allowed_users VALUES (?, ?, ?)').run('qa@example.com', `admin:qa:${req.headers['x-ogm-qa-run']}`, new Date().toISOString());
    const callback = encodeURIComponent(`${origin}/games`);
    if (!dropMail) mail('qa@example.com', `Open this link to sign in: ${origin}/auth/magic-link/verify?token=t2&callbackURL=${callback}`);
    dropMail = false;
    if (dropResponse) { dropResponse = false; req.socket.destroy(); } else res.writeHead(201).end();
  } else if (req.url.startsWith('/auth/magic-link/verify?token=t2')) {
    res.writeHead(302, { 'set-cookie': 'better-auth.session_token=qa-session; Path=/; HttpOnly', location: '/games' }).end();
  } else if (req.url === '/games') {
    res.writeHead(302, { location: '/all' }).end();
  } else if (req.url === '/all') {
    const playLabel = legacySpotlight ? 'Play Blobs' : 'Play';
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<button id="blobs">Blobs</button><div class="games-spotlight"><button id="play" aria-label="${playLabel}" hidden></button></div><script>document.querySelector('#blobs').onclick=()=>document.querySelector('#play').hidden=false;document.querySelector('#play').onclick=()=>location.href='/play/blobs';</script>`);
  } else if (req.url === '/play/blobs') {
    res.writeHead(302, { location: '/g/blobs' }).end();
  } else if (req.url === '/g/blobs') {
    res.writeHead(200, { 'content-type': 'text/html' }).end('<div class="game-frame"><iframe src="/game"></iframe></div>');
  } else if (req.url === '/game') {
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<button>Play</button><script>let i = 0; const labels = ['Endless', 'Blobs', 'Play']; document.querySelector('button').onclick = function () { if (i < labels.length) this.textContent = labels[i++]; else document.body.innerHTML = '<div data-gm-play-area></div>'; };</script>`);
  } else if (req.method === 'POST' && req.url === '/auth/sign-in/magic-link') {
    mail('qa@example.com', `Open this link to sign in:\n\n${origin}/auth/magic-link/verify?token=t1&callbackURL=${origin}/\n`);
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":true}');
  } else if (req.url.startsWith('/auth/magic-link/verify?token=t1')) {
    res.writeHead(302, { 'set-cookie': 'better-auth.session_token=qa-session; Path=/; HttpOnly', location: '/' }).end();
  } else if (req.url === '/api/v1/me' && signedIn) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ user: { id: 'u_qa', email: 'qa@example.com' }, platformRole: 'none', capability: 'player' }));
  } else if (req.url === '/') {
    res.writeHead(200, { 'content-type': 'text/html' }).end('<p>home</p>');
  } else {
    res.writeHead(401).end();
  }
});
server.listen(0, '127.0.0.1', () => writeFileSync(portFile, String(server.address().port)));
SERVER
node "$scratch/server.mjs" "$repo" "$scratch/data/ogm.sqlite3" "$scratch/port" "$scratch/requests" > /dev/null 2>&1 &
server_pid=$!
for _ in $(seq 50); do [[ -s $scratch/port ]] && break; sleep 0.1; done
origin=http://127.0.0.1:$(cat "$scratch/port")
printf 'OGM_APP_ORIGIN=%s\nOGM_DATA_DIR=%s\nOGM_QA_EMAILS=QA@example.com,other@example.com\n' "$origin" "$scratch/data" \
  > "$OGM_ENV_DIR/api.env"

"$signin" > "$scratch/out" 2>&1 || {
  cat "$scratch/out" >&2
  fail 'ogm-qa-signin failed against the fake app'
}
state=$HOME/.config/ogm/qa/storage.json
assert_eq 600 "$(stat -c %a "$state")" 'storage state is mode 600'
assert_eq 700 "$(stat -c %a "$(dirname "$state")")" 'its directory is mode 700'
assert_grep '"value": "qa-session"' "$state"
assert_grep '; account: player' "$scratch/out"
assert_not_grep 'qa-session' "$scratch/out"

# Exercise the Admin UI and phone first-run path using the fake app.
printf '{"cookies":[{"name":"admin","value":"1","domain":"127.0.0.1","path":"/","expires":-1,"httpOnly":false,"secure":false,"sameSite":"Lax"}],"origins":[]}' > "$scratch/admin-state.json"
"$signin" --admin-state "$scratch/admin-state.json" > "$scratch/out" 2>&1 || { cat "$scratch/out" >&2; cat "$scratch/requests" >&2; fail 'invite-to-play run failed'; }
assert_grep 'invite-to-play started Blobs Endless' "$scratch/out"
assert_grep 'POST /api/v1/admin/users' "$scratch/requests"
assert_grep 'QA allow-list entry removed' "$scratch/out"
curl -fsS "$origin/legacy-spotlight" > /dev/null
"$signin" --admin-state "$scratch/admin-state.json" > "$scratch/out" 2>&1 || { cat "$scratch/out" >&2; fail 'invite-to-play run against the older spotlight failed'; }
assert_grep 'invite-to-play started Blobs Endless' "$scratch/out"
assert_eq 2 "$(grep -c 'DELETE /api/v1/admin/users/qa%40example.com' "$scratch/requests")" 'both runs clean up the allow-list entry'
curl -fsS "$origin/fail-mail-once" > /dev/null
if "$signin" --admin-state "$scratch/admin-state.json" > "$scratch/out" 2>&1; then fail 'missing invitation unexpectedly passed'; fi
assert_grep 'QA allow-list entry removed' "$scratch/out"
assert_eq 3 "$(grep -c 'DELETE /api/v1/admin/users/qa%40example.com' "$scratch/requests")" 'failure cleans up allow-list entry'
curl -fsS "$origin/fail-response-once" > /dev/null
if "$signin" --admin-state "$scratch/admin-state.json" > "$scratch/out" 2>&1; then fail 'lost response unexpectedly passed'; fi
assert_grep 'reconciled an indeterminate add response' "$scratch/out"
assert_grep 'QA allow-list entry removed' "$scratch/out"
assert_eq 4 "$(grep -c 'DELETE /api/v1/admin/users/qa%40example.com' "$scratch/requests")" 'lost response cleans up allow-list entry'

if grep -E 'families|invites|admin/members' "$scratch/requests"; then fail 'no family, member or invitation call'; fi

printf 'qa-signin: ok\n'
