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
cat > "$scratch/signin" <<'SIGNIN'
#!/usr/bin/env bash
set -eu
[[ -z ${QA_TOKEN:-} && -z ${OGM_INTERNAL_TOKEN:-} ]] || exit 1
if [[ -n ${OGM_TEST_CHILD_PID:-} ]]; then
  sleep 120 &
  printf '%s\n' "$!" > "$OGM_TEST_CHILD_PID"
  wait
  exit 1
fi
while (($#)); do
  case "$1" in --out) out=$2; shift 2;; --email) email=$2; shift 2;; *) shift 2;; esac
done
[[ $email == qa@app.example.test ]] || exit 1
[[ ${OGM_TEST_SIGNIN_FAIL:-0} == 0 ]] || exit 1
printf '{"cookies":[{"name":"__Secure-better-auth.session_token","value":"%s","expires":2000000000}]}\n' "${OGM_TEST_COOKIE:-FRESH-COOKIE}" > "$out"
SIGNIN
chmod +x "$scratch/signin"
# The host supervisor is faked here; the real user-scope behavior is a post-deploy host check.
mkdir -p "$scratch/scope-bin"
cat > "$scratch/scope-bin/systemd-run" <<'SCOPE'
#!/usr/bin/env bash
printf '%s\n' "$*" > "$OGM_TEST_SCOPE_ARGS"
[[ ${OGM_TEST_SCOPE_FAIL:-0} == 0 ]] || exit 1
while (($#)); do
  [[ $1 == -- ]] && { shift; break; }
  shift
done
exec "$@"
SCOPE
chmod +x "$scratch/scope-bin/systemd-run"
export PATH="$scratch/scope-bin:$PATH" OGM_TEST_SCOPE_ARGS="$scratch/scope-args"
export OGM_QA_SIGNIN_CMD=$scratch/signin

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
        gameId: 'g_qa',
        cookieName: '__Secure-better-auth.session_token',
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

# A stalled internal API must not block a standalone run indefinitely.
start_server stall
set +e
timeout 60 "$session" > "$scratch/out" 2> "$scratch/err"
rc=$?
set -e
kill "$server_pid"
assert_eq 1 "$rc" 'a stalled API is bounded by the session helper'
assert_grep 'the API did not answer' "$scratch/err"
[[ ! -e $OGM_ENV_DIR/qa.env ]] || fail 'a stalled run wrote qa.env'

# Saved: the default address comes from the app's host, the env file is 600, and the cookie is never printed.
start_server ok
"$session" > "$scratch/out" 2> "$scratch/err"
assert_grep 'POST /internal/qa/session internal-secret {"email":"qa@app.example.test","provisionOnly":true}' "$scratch/requests"
assert_eq 600 "$(stat -c %a "$OGM_ENV_DIR/qa.env")" 'qa.env is 600'
assert_grep 'OGM_QA_SESSION_COOKIE=FRESH-COOKIE' "$OGM_ENV_DIR/qa.env"
assert_grep 'OGM_QA_GAME_ID=g_qa' "$OGM_ENV_DIR/qa.env"
# Browser captures use the shared Playwright state, so it must receive the same fresh session.
storage=$HOME/.config/ogm/qa/storage.json
[[ -f $storage ]] || fail 'a successful QA session did not refresh browser storage'
assert_eq 600 "$(stat -c %a "$storage")" 'browser storage is 600'
assert_grep 'FRESH-COOKIE' "$storage"
assert_grep '--property=RuntimeMaxSec=120s' "$scratch/scope-args"
assert_grep '--property=KillMode=control-group' "$scratch/scope-args"
assert_grep '--property=KillSignal=SIGKILL' "$scratch/scope-args"
assert_grep 'OGM_QA_SESSION_COOKIE ' "$scratch/out"
assert_not_grep 'SECRET-COOKIE-VALUE' "$scratch/out"
assert_not_grep 'SECRET-COOKIE-VALUE' "$scratch/err"
assert_not_grep 'FRESH-COOKIE' "$scratch/out"
# Failure to publish qa.env must not replace the browser capture state.
cp "$storage" "$scratch/before-publication"
mv "$OGM_ENV_DIR/qa.env" "$scratch/saved-qa.env"
mkdir "$OGM_ENV_DIR/qa.env"
if OGM_TEST_COOKIE=OTHER-COOKIE "$session" > "$scratch/out" 2> "$scratch/err"; then fail 'bad env destination was accepted'; fi
cmp "$scratch/before-publication" "$storage"
rmdir "$OGM_ENV_DIR/qa.env"
mv "$scratch/saved-qa.env" "$OGM_ENV_DIR/qa.env"
# If browser-state publication fails after qa.env was written, restore the earlier env session.
cp "$OGM_ENV_DIR/qa.env" "$scratch/before-storage-failure"
mv "$storage" "$scratch/saved-storage"
mkdir "$storage"
if OGM_TEST_COOKIE=OTHER-COOKIE "$session" > "$scratch/out" 2> "$scratch/err"; then fail 'bad storage destination was accepted'; fi
cmp "$scratch/before-storage-failure" "$OGM_ENV_DIR/qa.env"
rmdir "$storage"
mv "$scratch/saved-storage" "$storage"
# A configured host env directory still refreshes the standard browser state when --out is not supplied.
alt_env=$scratch/alternate-env
mkdir -p "$alt_env"
cp "$OGM_ENV_DIR/api.env" "$alt_env/api.env"
OGM_ENV_DIR=$alt_env OGM_TEST_COOKIE=ALTERNATE-COOKIE "$session" > /dev/null
assert_grep 'ALTERNATE-COOKIE' "$storage"
"$session" > /dev/null
# A custom session file must not replace the shared capture account.
cp "$storage" "$scratch/shared-storage"
"$session" --out "$scratch/custom-qa.env" > /dev/null
cmp "$scratch/shared-storage" "$storage"
# A failed sign-in cannot publish the internally minted session.
cp "$OGM_ENV_DIR/qa.env" "$scratch/previous"
cp "$storage" "$scratch/previous-storage"
if OGM_TEST_SIGNIN_FAIL=1 "$session" > "$scratch/out" 2> "$scratch/err"; then fail 'failed sign-in accepted'; fi
cmp "$scratch/previous" "$OGM_ENV_DIR/qa.env"
cmp "$scratch/previous-storage" "$storage"
# A missing user scope fails closed rather than signing in without containment.
if OGM_TEST_SCOPE_FAIL=1 "$session" > "$scratch/out" 2> "$scratch/err"; then fail 'scope failure was accepted'; fi
cmp "$scratch/previous" "$OGM_ENV_DIR/qa.env"

# The timeout must stop the signer and its children before releasing the lock.
mkdir -p "$scratch/timeout-bin"
cat > "$scratch/timeout-bin/timeout" <<'TIMEOUT'
#!/usr/bin/env bash
shift 2
exec /usr/bin/timeout --kill-after=1s 1s "$@"
TIMEOUT
chmod +x "$scratch/timeout-bin/timeout"
set +e
timeout 10 env PATH="$scratch/timeout-bin:$PATH" OGM_TEST_CHILD_PID="$scratch/child-pid" "$session" > "$scratch/out" 2> "$scratch/err"
rc=$?
set -e
assert_eq 1 "$rc" 'the signer timeout stops the process group promptly'
[[ -s $scratch/child-pid ]] || fail 'signer did not start its child'
child=$(cat "$scratch/child-pid")
state=$(ps -o stat= -p "$child" 2>/dev/null || true)
[[ -z $state || $state == Z* ]] || fail 'timed-out signer left its child running'
cmp "$scratch/previous" "$OGM_ENV_DIR/qa.env"

# The next run reuses the address it saved.
: > "$scratch/requests"
"$session" > /dev/null
assert_grep '{"email":"qa@app.example.test","provisionOnly":true}' "$scratch/requests"

echo 'qa-session: ok'
