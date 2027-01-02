#!/usr/bin/env bash
# ogm-qa-session against a fake API: it sends the internal token, keeps the QA session in a 600 env file by key name and
# never prints the cookie; a refusal writes nothing, and a host without the token stops with 65.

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
session=$repo/ops/bin/ogm-qa-session
# No internal token: a usage stop, nothing written.
printf 'OGM_API_PORT=1\n' > "$OGM_ENV_DIR/api.env"
set +e
"$session" > /dev/null 2> "$scratch/err"
rc=$?
set -e
assert_eq 65 "$rc" 'no internal token exits 65'
assert_grep 'no OGM_INTERNAL_TOKEN' "$scratch/err"
[[ ! -e $OGM_ENV_DIR/qa.env ]] || fail 'a refused run wrote qa.env'

cat > "$scratch/server.mjs" << 'SERVER'
import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';

const [log, mode] = process.argv.slice(2);
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    appendFileSync(log, `${req.method} ${req.url} ${req.headers['x-ogm-internal']} ${body}\n`);
    if (mode === 'stall') return;
    if (mode === 'refuse') {
      res.writeHead(409, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { code: 'qa_email_in_use' } }));
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        userId: 'u_qa',
        email: JSON.parse(body).email,
        ...(body.includes('maker-2') ? {} : { gameId: 'g_qa' }),
        cookie: { name: '__Secure-better-auth.session_token', value: process.env.OGM_TEST_COOKIE ?? 'FRESH-COOKIE' },
        expiresAt: '2033-05-18T03:33:20.000Z',
      }),
    );
  });
});
server.listen(0, '127.0.0.1', () => console.log(server.address().port));
SERVER

start_server() {
  : > "$scratch/requests"
  : > "$scratch/port"
  node "$scratch/server.mjs" "$scratch/requests" "$1" > "$scratch/port" &
  server_pid=$!
  for _ in $(seq 50); do [[ -s $scratch/port ]] && break; sleep 0.1; done
  printf 'OGM_API_PORT=%s\nOGM_INTERNAL_TOKEN=internal-secret\nOGM_APP_ORIGIN=https://app.example.test\n' \
    "$(cat "$scratch/port")" > "$OGM_ENV_DIR/api.env"
}

# The API refuses (an address already in use): exit 1, nothing written.
start_server refuse
set +e
"$session" > "$scratch/out" 2> "$scratch/err"
rc=$?
set -e
kill "$server_pid"
assert_eq 1 "$rc" 'a refusal exits 1'
assert_grep 'qa_email_in_use' "$scratch/err"
[[ ! -e $OGM_ENV_DIR/qa.env ]] || fail 'a refused run wrote qa.env'

# Check both timeout values; abort the default after the fake server receives the request.
cat > "$scratch/short timeout.cjs" << 'NODE'
const { watch } = require('node:fs');
const realTimeout = AbortSignal.timeout.bind(AbortSignal);
AbortSignal.timeout = (milliseconds) => {
  if (milliseconds !== Number(process.env.OGM_TEST_EXPECTED_TIMEOUT)) {
    throw new Error(`unexpected session timeout: ${milliseconds}`);
  }
  if (milliseconds === 500) return realTimeout(milliseconds);
  const controller = new AbortController();
  const watcher = watch(process.env.OGM_TEST_REQUESTS, () => {
    watcher.close();
    controller.abort(new DOMException('Timed out', 'TimeoutError'));
  });
  return controller.signal;
};
NODE
cat > "$scratch/node" << 'SH'
#!/usr/bin/env bash
exec "$OGM_TEST_NODE" --require "$OGM_TEST_TIMEOUT_PRELOAD" "$@"
SH
chmod +x "$scratch/node"

# A short helper deadline keeps the suite fast (#3229); `timeout 60` still catches a helper that ignores it.
start_server stall
set +e
OGM_QA_SESSION_TIMEOUT_MS=500 OGM_TEST_EXPECTED_TIMEOUT=500 OGM_TEST_NODE="$(command -v node)" \
  OGM_TEST_TIMEOUT_PRELOAD="$scratch/short timeout.cjs" OGM_TEST_REQUESTS="$scratch/requests" \
  PATH="$scratch:$PATH" timeout 60 "$session" > "$scratch/out" 2> "$scratch/err"
rc=$?
set -e
assert_eq 1 "$rc" 'a stalled API is bounded by the session helper'
assert_grep 'the API did not answer (TimeoutError)' "$scratch/err"
[[ ! -e $OGM_ENV_DIR/qa.env ]] || fail 'a stalled run wrote qa.env'
kill "$server_pid"
wait "$server_pid" 2> /dev/null || true

# A fresh stalled server confirms the default deadline is used for a real request.
start_server stall
set +e
env -u OGM_QA_SESSION_TIMEOUT_MS OGM_TEST_EXPECTED_TIMEOUT=75000 OGM_TEST_NODE="$(command -v node)" \
  OGM_TEST_TIMEOUT_PRELOAD="$scratch/short timeout.cjs" OGM_TEST_REQUESTS="$scratch/requests" \
  PATH="$scratch:$PATH" timeout 60 "$session" > "$scratch/out" 2> "$scratch/err"
rc=$?
set -e
kill "$server_pid"
assert_eq 1 "$rc" 'the default session timeout is bounded'
assert_grep 'the API did not answer (TimeoutError)' "$scratch/err"
assert_grep 'POST /internal/qa/session' "$scratch/requests"
[[ ! -e $OGM_ENV_DIR/qa.env ]] || fail 'a stalled run wrote qa.env'

# Saved: the fixed maker address comes from the app's host, the env file is 600, and the cookie is never printed.
start_server ok
"$session" > "$scratch/out" 2> "$scratch/err"
assert_grep 'POST /internal/qa/session internal-secret {"email":"qa-health-maker@app.example.test","provisionReviewGame":true}' "$scratch/requests"
assert_eq 600 "$(stat -c %a "$OGM_ENV_DIR/qa.env")" 'qa.env is 600'
assert_grep 'OGM_QA_SESSION_COOKIE=FRESH-COOKIE' "$OGM_ENV_DIR/qa.env"
assert_grep 'OGM_QA_GAME_ID=g_qa' "$OGM_ENV_DIR/qa.env"
# Browser captures use the shared Playwright state, so it must receive the same fresh session.
storage=$HOME/.config/ogm/qa/storage.json
[[ -f $storage ]] || fail 'a successful QA session did not refresh browser storage'
assert_eq 600 "$(stat -c %a "$storage")" 'browser storage is 600'
assert_grep 'FRESH-COOKIE' "$storage"
assert_grep 'OGM_QA_SESSION_COOKIE ' "$scratch/out"
assert_not_grep 'FRESH-COOKIE' "$scratch/out"
# A restarted server hands out a different cookie, to tell publications apart.
restart() {
  kill "$server_pid"
  wait "$server_pid" 2> /dev/null || true
  OGM_TEST_COOKIE=$1 start_server ok
}
# Failure to publish qa.env must not replace the browser capture state.
cp "$storage" "$scratch/before-publication"
mv "$OGM_ENV_DIR/qa.env" "$scratch/saved-qa.env"
mkdir "$OGM_ENV_DIR/qa.env"
restart OTHER-COOKIE
if "$session" > "$scratch/out" 2> "$scratch/err"; then fail 'bad env destination was accepted'; fi
cmp "$scratch/before-publication" "$storage"
rmdir "$OGM_ENV_DIR/qa.env"
mv "$scratch/saved-qa.env" "$OGM_ENV_DIR/qa.env"
# If browser-state publication fails after qa.env was written, restore the earlier env session.
cp "$OGM_ENV_DIR/qa.env" "$scratch/before-storage-failure"
mv "$storage" "$scratch/saved-storage"
mkdir "$storage"
if "$session" > "$scratch/out" 2> "$scratch/err"; then fail 'bad storage destination was accepted'; fi
cmp "$scratch/before-storage-failure" "$OGM_ENV_DIR/qa.env"
rmdir "$storage"
mv "$scratch/saved-storage" "$storage"
# A configured host env directory still refreshes the standard browser state when --out is not supplied.
alt_env=$scratch/alternate-env
mkdir -p "$alt_env"
restart ALTERNATE-COOKIE
cp "$OGM_ENV_DIR/api.env" "$alt_env/api.env"
OGM_ENV_DIR=$alt_env "$session" > /dev/null
assert_grep 'ALTERNATE-COOKIE' "$storage"
"$session" > /dev/null
# A custom session file must not replace the shared capture account.
cp "$storage" "$scratch/shared-storage"
"$session" --out "$scratch/custom-qa.env" > /dev/null
cmp "$scratch/shared-storage" "$storage"
# The second maker has files of its own and never replaces the first one's.
cp "$OGM_ENV_DIR/qa.env" "$scratch/first-qa.env"
restart SECOND-COOKIE
"$session" --second > "$scratch/out"
assert_grep 'internal-secret {"email":"qa-health-maker-2@app.example.test"}' "$scratch/requests"
assert_grep 'OGM_QA_SESSION_COOKIE=SECOND-COOKIE' "$OGM_ENV_DIR/qa-maker-2.env"
assert_not_grep 'OGM_QA_GAME_ID' "$OGM_ENV_DIR/qa-maker-2.env"
assert_eq 600 "$(stat -c %a "$OGM_ENV_DIR/qa-maker-2.env")" 'the second session is 600'
assert_grep 'SECOND-COOKIE' "$HOME/.config/ogm/qa/storage-maker-2.json"
assert_not_grep 'SECOND-COOKIE' "$scratch/out"
if "$session" --email qa-health-maker-2@app.example.test 2> "$scratch/err"; then fail 'the second maker signed in under the first one'; fi
assert_grep 'signs in with --second' "$scratch/err"
if "$session" --second --email qa-health-maker@app.example.test 2> "$scratch/err"; then fail 'the first maker signed in under the second one'; fi
assert_grep 'signs in with --second' "$scratch/err"
assert_grep 'OGM_QA_EMAIL=qa-health-maker-2@' "$OGM_ENV_DIR/qa-maker-2.env"
cmp "$scratch/first-qa.env" "$OGM_ENV_DIR/qa.env"
cmp "$scratch/shared-storage" "$storage"
echo 'qa-session: ok'
