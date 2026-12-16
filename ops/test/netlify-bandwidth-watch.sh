#!/usr/bin/env bash
# Exercise the hourly watcher against a read-only HTTP fixture and the real telemetry schema.
set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
server_pid=
cleanup() {
  if [[ -n $server_pid ]]; then
    kill "$server_pid" 2> /dev/null || true
    wait "$server_pid" 2> /dev/null || true
  fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT

watcher=$repo/ops/bin/ogm-netlify-bandwidth-watch
db=$scratch/data/ogm.sqlite3
state=$scratch/watcher-state/sample.json
attention=$scratch/attention
config=$scratch/netlify.json
out=$scratch/out
err=$scratch/err
mkdir "$scratch/data"

cat > "$config" << 'JSON'
{
  "userId": "selected",
  "users": {
    "unselected": { "auth": { "token": "unselected-fixture-token" } },
    "selected": { "auth": { "token": "bandwidth-fixture-token" } }
  }
}
JSON

cat > "$scratch/server.mjs" << 'JS'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

const [dir] = process.argv.slice(2);
const server = createServer((req, res) => {
  appendFileSync(join(dir, 'requests'), `${req.method} ${req.url}\n`);
  if (req.method !== 'GET' || req.url !== '/api/v1/accounts/fixture-team/bandwidth') {
    return res.writeHead(404).end();
  }
  if (req.headers.authorization !== 'Bearer bandwidth-fixture-token') return res.writeHead(401).end();
  const status = Number(readFileSync(join(dir, 'status'), 'utf8'));
  if (status === 302) return res.writeHead(status, { location: '/unexpected-redirect' }).end();
  res.writeHead(status, { 'content-type': 'application/json' }).end(readFileSync(join(dir, 'body')));
});
server.listen(0, '127.0.0.1', () => writeFileSync(join(dir, 'port'), String(server.address().port)));
JS

node "$scratch/server.mjs" "$scratch" &
server_pid=$!
for _ in $(seq 50); do [[ -s $scratch/port ]] && break; sleep 0.1; done
[[ -s $scratch/port ]] || fail 'fixture HTTP server did not start'
endpoint="http://127.0.0.1:$(cat "$scratch/port")"

cat > "$scratch/events.mjs" << 'JS'
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const [path, migration, ...events] = process.argv.slice(2);
const db = new DatabaseSync(path);
if (migration) db.exec(readFileSync(migration, 'utf8'));
const insert = db.prepare(`
  INSERT INTO client_events (received_at, at, kind, user_id, session_id, origin, app_version, device, detail_json)
  VALUES (?, '2000-01-01T00:00:00.000Z', ?, 'private-fixture-user', 'private-fixture-session', ?, 'fixture', ?, '{}')
`);
for (let index = 0; index < events.length; index += 4) {
  const [minutesAgo, kind, origin, device] = events.slice(index, index + 4);
  insert.run(new Date(Date.now() - Number(minutesAgo) * 60_000).toISOString(), kind, origin, device);
}
db.close();
JS

node --no-warnings "$scratch/events.mjs" "$db" "$repo"/packages/db/migrations/*_client_telemetry.sql
cp "$db" "$scratch/telemetry-backup.sqlite3"
events() { node --no-warnings "$scratch/events.mjs" "$db" '' "$@"; }

respond() {
  printf '%s\n' "$1" > "$scratch/status"
  printf '%s\n' "$2" > "$scratch/body"
}
sample() { respond 200 "{\"used\":$1,\"last_updated_at\":\"2026-01-01T$2:00Z\"}"; }

run() {
  local file result=0
  local -a settings=(--account fixture-team --db "${watch_db:-$db}" --attention "$attention")
  if [[ ${watcher_service_env:-} == 1 ]]; then settings=(); fi
  "$watcher" "${settings[@]}" --state "$state" \
    --config "$config" --test-endpoint "$endpoint" "$@" > "$out" 2> "$err" || result=$?
  for file in "$out" "$err" "$attention" "$state"; do
    [[ -e $file ]] || continue
    assert_not_grep 'bandwidth-fixture-token' "$file"
    assert_not_grep 'unselected-fixture-token' "$file"
    assert_not_grep 'private-fixture-user' "$file"
    assert_not_grep 'private-fixture-session' "$file"
  done
  return "$result"
}

run_ok() { run "$@" || { cat "$err" >&2; fail 'watcher failed against a valid fixture'; }; }
run_error() { if run "$@"; then fail 'watcher accepted a failing probe'; fi; }
assert_quiet() { assert_not_grep 'HS_ATTENTION netlify' "$out"; }
assert_sample() {
  node -e 'const s = require(process.argv[1]).sample;
    if (s.used !== Number(process.argv[2]) || s.last_updated_at !== process.argv[3]) process.exitCode = 1' \
    "$state" "$1" "2026-01-01T$2:00Z" || fail 'last accepted bandwidth sample is incorrect'
}

# A baseline and exact 150 MB delta are quiet. Preserve an open reference to the old inode to prove atomic replacement.
sample 1000000000 00:00
run_ok
assert_quiet
assert_sample 1000000000 00:00
assert_eq 600 "$(stat -c %a "$state")" 'bandwidth state is private'
ln "$state" "$scratch/baseline"
cp "$state" "$scratch/baseline-copy"
sample 1150000000 01:00
run_ok
assert_quiet
assert_grep '0.150 GB/h' "$out"
assert_grep '72.0 credits/day' "$out"
assert_sample 1150000000 01:00
cmp "$scratch/baseline" "$scratch/baseline-copy" || fail 'existing readers saw an in-place state write'
[[ ! -e $attention ]] || fail 'a quiet run wrote attention'

# Dry-run reports the rate from sample timestamps while leaving the baseline and attention alone.
sample 1175000000 01:30
cp "$state" "$scratch/accepted"
run_ok --dry-run
assert_quiet
assert_grep '0.050 GB/h' "$out"
assert_grep '24.0 credits/day' "$out"
cmp "$state" "$scratch/accepted" || fail 'dry-run changed the state'
[[ ! -e $attention ]] || fail 'dry-run wrote attention'
run_ok
assert_sample 1175000000 01:30
cp "$state" "$scratch/accepted"

for timestamp in 01:30 00:59; do
  sample 9999999999 "$timestamp"
  run_ok
  assert_quiet
  cmp "$state" "$scratch/accepted" || fail 'a repeated or stale timestamp changed the state'
done

for payload in '{"error":"bandwidth-fixture-token"}' \
  '{"used":1,"last_updated_at":"invalid"}' \
  '{"used":1,"last_updated_at":"2026-02-30T00:00:00Z"}' \
  '{"used":"1000000000","last_updated_at":"2026-01-01T02:30:00Z"}' \
  '{"used":-1,"last_updated_at":"2026-01-01T02:30:00Z"}' 'invalid: bandwidth-fixture-token'; do
  respond 200 "$payload"
  run_error
  assert_quiet
  cmp "$state" "$scratch/accepted" || fail 'an invalid response changed the state'
done
respond 302 '{}'
run_error
assert_not_grep '/unexpected-redirect' "$scratch/requests"
cmp "$state" "$scratch/accepted" || fail 'a redirect changed the state'

events 1 app_open https://burn-fixture.makeopen.games 'HeadlessChrome/131' \
  1 app_open https://qa-preview.example.test 'HeadlessChrome/131' \
  1 app_open https://burn-fixture.makeopen.games.example.test 'HeadlessChrome/131' \
  1 app_open https://burn-fixture.makeopen.games 'Chrome/131' \
  1 first_frame https://ignored-fixture.makeopen.games 'HeadlessChrome/131' \
  61 app_open https://expired-fixture.makeopen.games 'HeadlessChrome/131' \
  -10 app_open https://future-fixture.makeopen.games 'HeadlessChrome/131'

# The acceptance fixture raises exactly two alerts, one for each independent probe.
sample 2175000000 02:30
run_ok --dry-run
assert_grep '1.000 GB/h' "$out"
cmp "$state" "$scratch/accepted" || fail 'an alerting dry-run changed the state'
[[ ! -e $attention ]] || fail 'an alerting dry-run wrote attention'
HOME=$scratch OGM_NETLIFY_ACCOUNT=fixture-team OGM_DATA_DIR='~/data' HS_ATTENTION=$attention \
  OGM_QA_ATTENTION=$scratch/secondary-attention watcher_service_env=1 run_ok
[[ ! -e $scratch/secondary-attention ]] || fail 'OGM_QA_ATTENTION took precedence over HS_ATTENTION'
assert_grep '1.000 GB/h' "$out"
assert_grep '480.0 credits/day' "$out"
assert_grep 'HS_ATTENTION netlify:' "$out"
assert_grep 'HS_ATTENTION netlify-automation:' "$out"
assert_grep '1 automated app open in the last hour (burn-fixture.makeopen.games=1)' "$attention"
assert_eq 1 "$(grep -Ec '^- [0-9]{2}:[0-9]{2}Z HS_ATTENTION netlify: ' "$attention")" 'one burn attention'
assert_eq 1 "$(grep -Ec '^- [0-9]{2}:[0-9]{2}Z HS_ATTENTION netlify-automation: ' "$attention")" 'one automation attention'
assert_eq 2 "$(wc -l < "$attention")" 'exactly two attention lines'
for host in qa-preview.example.test makeopen.games.example.test ignored-fixture expired-fixture future-fixture; do
  assert_not_grep "$host" "$attention"
done
assert_sample 2175000000 02:30
run_ok
assert_quiet
assert_eq 2 "$(wc -l < "$attention")" 'an identical retry appended no alerts'

# Failed HTTP cannot hide a new QA open. A further failure with no new rows preserves the entire state.
events 1 app_open https://preview-fixture.netlify.app 'Android 14; Pixel 7' \
  1 app_open https://iphone-fixture.netlify.app 'CPU iPhone OS 17_5 like Mac OS X'
respond 502 '{"message":"bandwidth-fixture-token"}'
run_error
assert_grep 'HS_ATTENTION netlify-automation:' "$out"
assert_not_grep 'HS_ATTENTION netlify:' "$out"
assert_grep 'preview-fixture.netlify.app' "$attention"
assert_grep 'iphone-fixture.netlify.app' "$attention"
assert_sample 2175000000 02:30
cp "$state" "$scratch/accepted"
run_error
assert_quiet
cmp "$state" "$scratch/accepted" || fail 'HTTP failure changed the accepted state'
assert_eq 3 "$(wc -l < "$attention")" 'new automation appends one summary even with failed bandwidth'

# A missing database cannot hide a burn. Over a two-hour interval the byte threshold remains an absolute delta.
sample 2325000001 04:30
watch_db=$scratch/missing.sqlite3 run_error
assert_grep 'HS_ATTENTION netlify:' "$out"
assert_grep '0.075 GB/h' "$out"
assert_grep '36.0 credits/day' "$out"
assert_sample 2325000001 04:30
[[ ! -e $scratch/missing.sqlite3 ]] || fail 'the watcher created a database'

# The first lower counter in a new period becomes the baseline for its next interval.
sample 100000000 05:30
run_ok
assert_quiet
assert_sample 100000000 05:30
sample 125000000 06:30
run_ok
assert_quiet
assert_grep '0.025 GB/h' "$out"

# A release-host restore can roll back SQLite IDs while the watcher checkpoint survives.
cp "$scratch/telemetry-backup.sqlite3" "$db"
events 0 app_open https://restore-fixture.netlify.app 'HeadlessChrome/131'
run_ok
assert_grep 'HS_ATTENTION netlify-automation:' "$out"
assert_grep '(restore-fixture.netlify.app=1)' "$out"
assert_not_grep 'HS_ATTENTION netlify:' "$out"
run_ok
assert_quiet

assert_eq 'GET /api/v1/accounts/fixture-team/bandwidth' "$(sort -u "$scratch/requests")" 'bandwidth probes only perform the expected GET'
assert_eq 600 "$(stat -c %a "$state")" 'replacement state remains private'
assert_eq "$state" "$(find "$(dirname "$state")" -type f)" 'no temporary state files remain'
printf 'netlify-bandwidth-watch: ok\n'
