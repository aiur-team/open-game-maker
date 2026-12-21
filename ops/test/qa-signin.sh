#!/usr/bin/env bash
# ogm-qa-signin against a fake API: it mints a fixed QA account's session with the internal token and saves a 600
# Playwright storage state, never printing the cookie. A missing token stops with 65; a refusal writes nothing.

set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
server_pid=
trap '[[ -n $server_pid ]] && kill $server_pid 2> /dev/null; rm -rf -- "$scratch"' EXIT

export HOME=$scratch/home
export OGM_ENV_DIR=$HOME/.config/ogm/env
mkdir -p "$OGM_ENV_DIR"
signin=$repo/ops/bin/ogm-qa-signin
state=$HOME/.config/ogm/qa/storage.json

printf 'OGM_API_PORT=1\nOGM_APP_ORIGIN=https://app.example.test\n' > "$OGM_ENV_DIR/api.env"
set +e
"$signin" > /dev/null 2> "$scratch/err"
rc=$?
set -e
assert_eq 65 "$rc" 'no internal token exits 65'
[[ ! -e $state ]] || fail 'a refused run wrote a storage state'

cat > "$scratch/server.mjs" << 'SERVER'
import { appendFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';

const [portFile, log] = process.argv.slice(2);
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    appendFileSync(log, `${req.method} ${req.url} ${req.headers['x-ogm-internal']} ${body}\n`);
    if (JSON.parse(body).role === 'admin') return res.writeHead(409).end();
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        cookie: { name: '__Secure-better-auth.session_token', value: 'QA-COOKIE' },
        expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
      }),
    );
  });
});
server.listen(0, '127.0.0.1', () => writeFileSync(portFile, String(server.address().port)));
SERVER
node "$scratch/server.mjs" "$scratch/port" "$scratch/requests" &
server_pid=$!
for _ in $(seq 50); do [[ -s $scratch/port ]] && break; sleep 0.1; done
printf 'OGM_API_PORT=%s\nOGM_INTERNAL_TOKEN=internal-secret\nOGM_APP_ORIGIN=https://app.example.test\n' \
  "$(cat "$scratch/port")" > "$OGM_ENV_DIR/api.env"

if "$signin" --role admin > "$scratch/out" 2>&1; then fail 'a refusal was accepted'; fi
[[ ! -e $state ]] || fail 'a refused run wrote a storage state'

"$signin" > "$scratch/out" 2>&1 || { cat "$scratch/out" >&2; fail 'ogm-qa-signin failed against the fake API'; }
assert_grep 'POST /internal/qa/session internal-secret {"email":"qa-health-maker@app.example.test","provisionReviewGame":true}' "$scratch/requests"
"$signin" --role player --out "$scratch/player.json" > "$scratch/out" 2>&1 || fail 'the player sign-in failed'
assert_grep 'POST /internal/qa/health-session internal-secret {"email":"qa-health-player@app.example.test","role":"player"}' "$scratch/requests"
assert_eq 600 "$(stat -c %a "$state")" 'storage state is mode 600'
assert_eq 700 "$(stat -c %a "$(dirname "$state")")" 'its directory is mode 700'
assert_grep '"value":"QA-COOKIE"' "$state"
assert_grep '"domain":"app.example.test"' "$state"
node - "$state" <<'NODE'
const { readFileSync } = require('node:fs');
const { cookies } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
if (typeof cookies[0]?.expires !== 'number' || !(cookies[0].expires > Date.now() / 1000)) {
  throw new Error('QA storage cookie must have a future numeric expiry');
}
NODE
assert_not_grep 'QA-COOKIE' "$scratch/out"

printf 'OGM_WEB_PREVIEW_ORIGIN=https://preview.example.test:8444\n' > "$OGM_ENV_DIR/web.env"
qa_state=$scratch/qa/storage.json
"$signin" --role qa --out "$qa_state" > "$scratch/out" 2>&1 || { cat "$scratch/out" >&2; fail 'the QA sign-in failed'; }
assert_grep 'POST /internal/qa/health-session internal-secret {"email":"qa-health-qa@app.example.test","role":"qa"}' "$scratch/requests"
assert_grep '"domain":"preview.example.test"' "$qa_state"
assert_eq 600 "$(stat -c %a "$qa_state")" 'QA storage state is mode 600'
assert_not_grep 'QA-COOKIE' "$scratch/out"

printf 'qa-signin: ok\n'
