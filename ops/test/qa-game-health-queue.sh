#!/usr/bin/env bash
set -euo pipefail
test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
cat > "$scratch/systemctl" <<'SH'
#!/usr/bin/env bash
[[ -z ${SYSTEMCTL_CALLS:-} ]] || printf '%s\n' "$*" >> "$SYSTEMCTL_CALLS"
exit "${SYSTEMCTL_RC:-0}"
SH
cat > "$scratch/health" <<'SH'
#!/usr/bin/env bash
printf 'run %s\n' "$*" >> "$CALLS"
exit "${HEALTH_RC:-0}"
SH
cat > "$scratch/sessions" <<'SH'
#!/usr/bin/env bash
printf 'sessions %s\n' "$*" >> "$CALLS"
exit "${SESSIONS_RC:-0}"
SH
chmod +x "$scratch/systemctl" "$scratch/health" "$scratch/sessions"
export OGM_QA_HEALTH_SESSIONS=$scratch/sessions
export OGM_QA_ROOT=$scratch/state OGM_SYSTEMCTL=$scratch/systemctl OGM_QA_GAME_HEALTH=$scratch/health CALLS=$scratch/calls
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$repo"
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$repo"
assert_eq 2 "$(find "$OGM_QA_ROOT/game-health-requests" -type f | wc -l)" 'two ticks are durable even while a worker is active'
set +e
OGM_QA_ATTENTION=$scratch/attention SYSTEMCTL_RC=1 "$repo/ops/bin/ogm-qa-game-health-queue" --repo "$repo"
rc=$?
set -e
assert_eq 1 "$rc" 'a failed worker activation fails the trigger'
assert_grep 'Game health incomplete: worker could not start; request retained' "$scratch/attention"
: > "$CALLS"
set +e
HEALTH_RC=2 "$repo/ops/bin/ogm-qa-game-health-drain" --repo "$repo"
rc=$?
set -e
assert_eq 2 "$rc" 'infrastructure failure stops the drain'
assert_eq 1 "$(grep -c '^run ' "$CALLS")" 'duplicate pending ticks run the matrix once per activation'
assert_eq 1 "$(find "$OGM_QA_ROOT/game-health-requests" -type f | wc -l)" 'one copy of failed work remains queued'
HEALTH_RC=3 "$repo/ops/bin/ogm-qa-game-health-drain" --repo "$repo"
assert_eq 0 "$(find "$OGM_QA_ROOT/game-health-requests" -type f | wc -l)" 'no-access work does not pin the queue'
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$repo"
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$repo"
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$repo"
: > "$CALLS"
SESSIONS_RC=1 "$repo/ops/bin/ogm-qa-game-health-drain" --repo "$repo"
assert_eq 'sessions --renew' "$(head -n 1 "$CALLS")" 'sessions are renewed before the first matrix'
assert_eq 1 "$(grep -c '^run ' "$CALLS")" 'duplicate ticks run one matrix, even if renewal fails'
assert_eq 0 "$(find "$OGM_QA_ROOT/game-health-requests" -type f | wc -l)" 'completed requests leave the queue'
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$repo" --game blobs --build build_1
"$repo/ops/bin/ogm-qa-game-health-drain" --repo "$repo"
assert_grep '--game blobs --build build_1' "$CALLS"
: > "$CALLS"
"$repo/ops/bin/ogm-qa-game-health-drain" --repo "$repo"
[[ ! -s $CALLS ]] || fail 'an idle retry must not renew sessions'
for _ in 1 2; do
  "$repo/ops/bin/ogm-qa-game-health-queue" --repo "$repo"
  OGM_QA_ATTENTION=$scratch/renewal SESSIONS_RC=1 "$repo/ops/bin/ogm-qa-game-health-drain" --repo "$repo"
done
assert_eq 1 "$(grep -c 'session renewal failed' "$scratch/renewal")" 'a continuing renewal failure alerts once'
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$repo"
"$repo/ops/bin/ogm-qa-game-health-drain" --repo "$repo"
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$repo"
OGM_QA_ATTENTION=$scratch/renewal SESSIONS_RC=1 "$repo/ops/bin/ogm-qa-game-health-drain" --repo "$repo"
assert_eq 2 "$(grep -c 'session renewal failed' "$scratch/renewal")" 'a new failure after a recovery alerts again'

# Exercise the real queue and runner with a local database and a fake browser.
fixture=$scratch/dedupe
mkdir -p "$fixture/env" "$fixture/data" "$fixture/checkout"
python3 - "$fixture/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
db.executescript("""
create table games (id text, slug text, delisted_at text, release_state text);
create table builds (id text, game_id text);
create table branches (game_id text, name text, latest_build_id text);
insert into games values ('g1', 'blobs', null, 'released');
insert into builds values ('b1', 'g1'), ('b2', 'g1');
insert into branches values ('g1', 'main', 'b1');
""")
db.commit()
PY
printf 'OGM_DATA_DIR=%s\n' "$fixture/data" > "$fixture/env/api.env"
printf 'OGM_QA_SESSION_EMAIL=qa-health-player@example.test\nOGM_QA_SESSION_COOKIE=first\n' > "$fixture/env/qa-health-player.env"
printf '%040d %040d %040d\n' 1 2 3 > "$fixture/identity"
cat > "$fixture/identity-cmd" <<'SH'
#!/usr/bin/env bash
cat "$FIXTURE/identity"
SH
cat > "$fixture/browser" <<'SH'
#!/usr/bin/env bash
role=$6 device=$8 out=${10}
printf '%s %s %s\n' "$4" "$role" "$device" >> "$FIXTURE/browser-calls"
if [[ $role == player && " $* " != *' --expect-build '* ]]; then exit 2; fi
if [[ ${DRIFT:-} == 1 && ! -e $FIXTURE/drifted ]]; then
  printf '%040d %040d %040d\n' 10 4 3 > "$FIXTURE/identity"
  touch "$FIXTURE/drifted"
fi
if [[ ${CREATE_MAKER:-} == 1 && $role == maker && $device == iphone && ! -e $FIXTURE/created-maker ]]; then
  touch "$FIXTURE/env/qa-health-maker.env" "$FIXTURE/created-maker"
  printf '{"failures":["missing maker session"]}\n' > "$out/health-check.json"
  exit 1
fi
if [[ ${MAKER_INCOMPLETE:-} == 1 && $role == maker && $device == iphone ]]; then
  printf '{"failures":["no free capture slot after 90000 ms"]}\n' > "$out/health-check.json"
  exit 1
fi
if [[ ${TRANSIENT_MAKER:-} == 1 && $role == maker && $device == iphone ]]; then
  printf '{"failures":["HTTP 503 https://app.example/api/v1/games/g1"]}\n' > "$out/health-check.json"
  exit 1
fi
if [[ ${MIXED_DEADLINE:-} == 1 && $role == maker && $device == iphone ]]; then
  printf '{"failures":["health check exceeded its browser deadline","bridge error"]}\n' > "$out/health-check.json"
  exit 1
fi
if [[ ${TRANSPORT_FLAG:-} == 1 && $role == maker && $device == iphone ]]; then
  printf '{"releaseTransportFailed":true,"failures":["bridge error"]}\n' > "$out/health-check.json"
  exit 1
fi
if [[ ${MIXED_GAME:-} == 1 && $role == maker && $device == iphone ]]; then
  printf -v fault '%064d' 0
  printf '{"gameId":"g1","buildId":"%s","role":"maker","actualRole":"maker","observedBuild":"%s","observedBuildMatches":true,"buildDocumentLoaded":true,"gameFrameFaults":["%s"],"failures":["the game frame reported an uncaught JavaScript error","HTTP 503 https://app.example/other"]}\n' "$4" "$4" "$fault" > "$out/health-check.json"
  exit 1
fi
if [[ ${CHANGE_BUILD:-} == 1 && $role == player && $device == iphone ]]; then
  python3 - "$FIXTURE/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
with sqlite3.connect(sys.argv[1]) as db: db.execute("update branches set latest_build_id = 'b2' where game_id = 'g1'")
PY
  printf '{"failures":["the tile opened a different build than the one published"]}\n' > "$out/health-check.json"
  exit 1
fi
case $role in player) digit=a ;; maker) digit=b ;; admin) digit=c ;; esac
printf -v hash '%064d' 0
hash=${hash//0/$digit}
if [[ ${NO_ACCESS:-} == 1 && $role == player && $device == iphone ]]; then
  printf '{"missingQaInvite":true,"sessionUserHash":"%s","failures":["session is not the requested player for this game","HTTP 403 https://app.example/api/v1/games/g1"]}\n' "$hash" > "$out/health-check.json"
  exit 1
fi
if [[ ($role == player && $device == iphone) || (${MULTI_FAIL:-} == 1 && $role == maker && $device == iphone) ]]; then
  printf '{"failures":["bridge error"]}\n' > "$out/health-check.json"
  exit 1
fi
printf '{"failures":[],"actualRole":"%s","sessionUserHash":"%s"}\n' "$role" "$hash" > "$out/health-check.json"
SH
cat > "$fixture/repair" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$FIXTURE/repair-attempts"
[[ ! -e $FIXTURE/repair-down ]] || exit 1
printf '%s\n' "$*" >> "$FIXTURE/repairs"
SH
chmod +x "$fixture/identity-cmd" "$fixture/browser" "$fixture/repair"
export FIXTURE=$fixture OGM_ENV_DIR=$fixture/env OGM_QA_ROOT=$fixture/state OGM_QA_ATTENTION=$fixture/attention
export SYSTEMCTL_CALLS=$fixture/systemctl-calls
export OGM_QA_HEALTH_IDENTITY_CMD=$fixture/identity-cmd OGM_QA_GM=$fixture/browser OGM_QA_GAME_REPAIR=$fixture/repair
export OGM_QA_GAME_HEALTH=$repo/ops/bin/ogm-qa-game-health
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$fixture/checkout"
"$repo/ops/bin/ogm-qa-game-health-drain" --repo "$fixture/checkout" > "$fixture/first"
assert_eq 6 "$(wc -l < "$fixture/browser-calls")" 'each role and device runs once on the first tick'
printf 'OGM_QA_SESSION_EMAIL=qa-health-player@example.test\nOGM_QA_SESSION_COOKIE=renewed\n' > "$fixture/env/qa-health-player.env"
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$fixture/checkout"
assert_eq 0 "$(find "$OGM_QA_ROOT/game-health-requests" -type f | wc -l)" 'routine session renewal does not queue completed pairs'
printf '\n\n' > "$OGM_QA_ROOT/game-health-requests/tick.retained"
before_starts=$(wc -l < "$SYSTEMCTL_CALLS")
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$fixture/checkout"
assert_eq 1 "$(find "$OGM_QA_ROOT/game-health-requests" -type f | wc -l)" 'settled work does not add another retained tick'
assert_eq "$((before_starts + 1))" "$(wc -l < "$SYSTEMCTL_CALLS")" 'a retained tick reactivates the worker'
"$repo/ops/bin/ogm-qa-game-health-drain" --repo "$fixture/checkout" > "$fixture/retained"
assert_eq 6 "$(wc -l < "$fixture/browser-calls")" 'the failed pair is not checked again for the same build'
assert_eq 1 "$(wc -l < "$fixture/repairs")" 'one failed game opens one repair ticket'
assert_eq 1 "$(grep -c 'P0 game health failed:' "$fixture/attention")" 'one failure produces one attention line'
rc=0
"$OGM_QA_GAME_HEALTH" --repo "$fixture/checkout" --game blobs --build b1 > "$fixture/direct" || rc=$?
assert_eq 1 "$rc" 'a cached failure still reports the failed matrix'
assert_eq 6 "$(wc -l < "$fixture/browser-calls")" 'a direct run also reuses the failed pair'
python3 - "$OGM_QA_ROOT/game-health-results" <<'PY'
import json, pathlib, sys
for path in pathlib.Path(sys.argv[1]).glob('game-*.json'):
    value = json.loads(path.read_text())
    value['alerted'] = False
    path.write_text(json.dumps(value))
PY
rc=0
"$OGM_QA_GAME_HEALTH" --repo "$fixture/checkout" --game blobs --build b1 > "$fixture/alert-recovery" || rc=$?
assert_eq 1 "$rc" 'the cached failure remains terminal after alert recovery'
assert_eq 1 "$(grep -c 'P0 game health failed:' "$fixture/attention")" 'an already appended alert is not duplicated after a crash'
python3 - "$fixture/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
db.execute("update branches set latest_build_id = 'b2' where game_id = 'g1'")
db.commit()
PY
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$fixture/checkout"
"$repo/ops/bin/ogm-qa-game-health-drain" --repo "$fixture/checkout" > "$fixture/second"
assert_eq 12 "$(wc -l < "$fixture/browser-calls")" 'a new build checks every pair again'
assert_eq 2 "$(wc -l < "$fixture/repairs")" 'a failed new build updates the repair ticket'
printf '%040d %040d %040d\n' 3 2 3 > "$fixture/identity"
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$fixture/checkout"
"$repo/ops/bin/ogm-qa-game-health-drain" --repo "$fixture/checkout" > "$fixture/app-change"
assert_eq 18 "$(wc -l < "$fixture/browser-calls")" 'a new app deployment rechecks every pair'
printf '%040d %040d %040d\n' 3 4 3 > "$fixture/identity"
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$fixture/checkout"
"$repo/ops/bin/ogm-qa-game-health-drain" --repo "$fixture/checkout" > "$fixture/host-change"
assert_eq 24 "$(wc -l < "$fixture/browser-calls")" 'a new games-host deployment rechecks every pair'

printf '%040d %040d %040d\n' 5 4 3 > "$fixture/identity"
touch "$fixture/repair-down"
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$fixture/checkout"
before_attempts=$(wc -l < "$fixture/repair-attempts")
rc=0
MULTI_FAIL=1 "$repo/ops/bin/ogm-qa-game-health-drain" --repo "$fixture/checkout" > "$fixture/repair-failed" || rc=$?
assert_eq 2 "$rc" 'an unavailable repair service leaves the request queued'
assert_eq 30 "$(wc -l < "$fixture/browser-calls")" 'the failed repair attempt still records browser results'
assert_eq "$((before_attempts + 1))" "$(wc -l < "$fixture/repair-attempts")" 'multiple failures make one delivery attempt per game'
rm -- "$fixture/repair-down"
"$repo/ops/bin/ogm-qa-game-health-drain" --repo "$fixture/checkout" > "$fixture/repair-retry"
assert_eq 30 "$(wc -l < "$fixture/browser-calls")" 'repair delivery retries without another browser run'
assert_eq 5 "$(wc -l < "$fixture/repairs")" 'the pending repair is delivered once'
assert_eq 5 "$(grep -c 'P0 game health failed:' "$fixture/attention")" 'repair retry does not repeat attention'

python3 - "$OGM_QA_ROOT/game-health-results" <<'PY'
import json, pathlib, sys
for path in pathlib.Path(sys.argv[1]).glob('pair-*.json'):
    value = json.loads(path.read_text())
    value['checkedAt'] -= 86400000
    path.write_text(json.dumps(value))
PY
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$fixture/checkout"
"$repo/ops/bin/ogm-qa-game-health-drain" --repo "$fixture/checkout" > "$fixture/daily"
assert_eq 34 "$(wc -l < "$fixture/browser-calls")" 'daily refresh runs only previously passing pairs'
assert_eq 5 "$(wc -l < "$fixture/repairs")" 'daily refresh does not reopen a failed pair'
assert_eq 5 "$(grep -c 'P0 game health failed:' "$fixture/attention")" 'daily refresh does not repeat attention'

printf '%040d %040d %040d\n' 6 4 3 > "$fixture/identity"
"$OGM_QA_GAME_HEALTH" --repo "$fixture/checkout" --game blobs --build b2 > "$fixture/concurrent-a" &
first=$!
"$OGM_QA_GAME_HEALTH" --repo "$fixture/checkout" --game blobs --build b2 > "$fixture/concurrent-b" &
second=$!
wait "$first" || [[ $? == 1 ]]
wait "$second" || [[ $? == 1 ]]
assert_eq 40 "$(wc -l < "$fixture/browser-calls")" 'concurrent callers share one serialized matrix'
printf '%040d %040d %040d\n' 5 4 3 > "$fixture/identity"
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$fixture/checkout"
"$repo/ops/bin/ogm-qa-game-health-drain" --repo "$fixture/checkout" > "$fixture/rollback"
assert_eq 46 "$(wc -l < "$fixture/browser-calls")" 'returning to an earlier deployment still rechecks every pair'

printf '%040d %040d %040d\n' 9 4 3 > "$fixture/identity"
before_repairs=$(wc -l < "$fixture/repairs")
rc=0
DRIFT=1 "$OGM_QA_GAME_HEALTH" --repo "$fixture/checkout" --game blobs --build b2 > "$fixture/drift" || rc=$?
assert_eq 75 "$rc" 'a deployment change during a check leaves the matrix retryable'
assert_eq "$before_repairs" "$(wc -l < "$fixture/repairs")" 'deployment drift does not file a stale repair'
assert_not_grep 'P0 game health failed:' "$fixture/drift"

printf '%040d %040d %040d\n' 11 4 3 > "$fixture/identity"
rc=0
CREATE_MAKER=1 "$OGM_QA_GAME_HEALTH" --repo "$fixture/checkout" --game blobs --build b2 > "$fixture/provisioning" || rc=$?
assert_eq 75 "$rc" 'session provisioning during a leg keeps the matrix retryable'
rc=0
"$OGM_QA_GAME_HEALTH" --repo "$fixture/checkout" --game blobs --build b2 > "$fixture/provisioned" || rc=$?
assert_eq 1 "$rc" 'the newly provisioned role can complete on retry'
assert_grep 'blobs maker/iphone: ok' "$fixture/provisioned"
printf '%040d %040d %040d\n' 12 4 3 > "$fixture/identity"
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$fixture/checkout"
rc=0
MAKER_INCOMPLETE=1 "$repo/ops/bin/ogm-qa-game-health-drain" --repo "$fixture/checkout" > "$fixture/mixed" || rc=$?
assert_eq 2 "$rc" 'an incomplete pair remains queued alongside a terminal failure'
attempts=$(wc -l < "$fixture/browser-calls")
"$repo/ops/bin/ogm-qa-game-health-drain" --repo "$fixture/checkout" > "$fixture/recovered"
assert_eq "$((attempts + 1))" "$(wc -l < "$fixture/browser-calls")" 'recovery runs only the previously incomplete pair'
printf '%040d %040d %040d\n' 13 4 3 > "$fixture/identity"
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$fixture/checkout"
NO_ACCESS=1 "$repo/ops/bin/ogm-qa-game-health-drain" --repo "$fixture/checkout" > "$fixture/no-access"
attempts=$(wc -l < "$fixture/browser-calls")
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$fixture/checkout"
assert_eq 0 "$(find "$OGM_QA_ROOT/game-health-requests" -type f | wc -l)" 'an unchanged missing invite does not queue another browser'
assert_eq "$attempts" "$(wc -l < "$fixture/browser-calls")" 'a missing invite is cached until access is refreshed'

sequence=13
for kind in TRANSIENT_MAKER MIXED_DEADLINE TRANSPORT_FLAG; do
  sequence=$((sequence + 1))
  printf '%040d %040d %040d\n' "$sequence" 4 3 > "$fixture/identity"
  "$repo/ops/bin/ogm-qa-game-health-queue" --repo "$fixture/checkout"
  rc=0
  env "$kind=1" "$repo/ops/bin/ogm-qa-game-health-drain" --repo "$fixture/checkout" > "$fixture/transient" || rc=$?
  assert_eq 2 "$rc" 'a transport or deadline failure remains retryable'
  attempts=$(wc -l < "$fixture/browser-calls")
  "$repo/ops/bin/ogm-qa-game-health-drain" --repo "$fixture/checkout" > "$fixture/transient-recovered"
  assert_eq "$((attempts + 1))" "$(wc -l < "$fixture/browser-calls")" 'only the previously inconclusive pair is retried'
done
printf '%040d %040d %040d\n' 17 4 3 > "$fixture/identity"
MIXED_GAME=1 "$OGM_QA_GAME_HEALTH" --repo "$fixture/checkout" --game blobs --build b2 > "$fixture/mixed-game" || [[ $? == 1 ]]
attempts=$(wc -l < "$fixture/browser-calls")
"$OGM_QA_GAME_HEALTH" --repo "$fixture/checkout" --game blobs --build b2 > "$fixture/mixed-game-again" || [[ $? == 1 ]]
assert_eq "$attempts" "$(wc -l < "$fixture/browser-calls")" 'a verified game fault is retained despite an unrelated HTTP failure'

# A repair must survive a new build replacing the failed one.
python3 - "$fixture/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
db.execute("update branches set latest_build_id = 'b1' where game_id = 'g1'")
db.commit()
PY
touch "$fixture/repair-down"
before_repairs=$(wc -l < "$fixture/repairs")
rc=0
OGM_QA_ROOT=$fixture/pending-repair "$OGM_QA_GAME_HEALTH" --repo "$fixture/checkout" --game blobs --build b1 > "$fixture/old-failure" || rc=$?
assert_eq 2 "$rc" 'an undelivered repair remains retryable'
python3 - "$fixture/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
db.execute("update branches set latest_build_id = 'b2' where game_id = 'g1'")
db.commit()
PY
rm -- "$fixture/repair-down"
OGM_QA_ROOT=$fixture/pending-repair "$OGM_QA_GAME_HEALTH" --repo "$fixture/checkout" --game blobs --build b1 > "$fixture/old-retry"
assert_eq "$((before_repairs + 1))" "$(wc -l < "$fixture/repairs")" 'the superseded build still delivers its pending repair'

python3 - "$fixture/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
with sqlite3.connect(sys.argv[1]) as db: db.execute("update branches set latest_build_id = 'b1' where game_id = 'g1'")
PY
before_repairs=$(wc -l < "$fixture/repairs")
rc=0
OGM_QA_ROOT=$fixture/moving-build OGM_QA_ATTENTION=$fixture/moving-attention CHANGE_BUILD=1 \
  "$OGM_QA_GAME_HEALTH" --repo "$fixture/checkout" --game blobs --build b1 > "$fixture/moving-build-log" || rc=$?
assert_eq 75 "$rc" 'a build replaced during the browser check stays retryable'
assert_eq "$before_repairs" "$(wc -l < "$fixture/repairs")" 'a superseded build does not file a repair'
assert_not_grep 'P0 game health failed:' "$fixture/moving-attention"

python3 - "$fixture/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
db.executescript("""
alter table games add column visibility text default 'listed';
alter table games add column published_release_id text;
alter table games add column test integer not null default 0;
alter table builds add column status text default 'tested';
alter table builds add column artifact text default 'present';
create table releases (id text, game_id text, build_id text, snapshot_id text);
create table override_snapshots (id text, game_id text, build_id text);
create table app_meta (key text, value text);
update builds set artifact = 'missing' where id = 'b2';
""")
db.commit()
PY
before_repairs=$(wc -l < "$fixture/repairs")
attempts=$(wc -l < "$fixture/browser-calls")
rc=0
OGM_QA_ROOT=$fixture/missing-build-state OGM_QA_ATTENTION=$fixture/missing-build-attention \
  "$OGM_QA_GAME_HEALTH" --repo "$fixture/checkout" --game blobs --build b2 > "$fixture/missing-build" || rc=$?
assert_eq 1 "$rc" 'a missing serving build is a reported failure'
assert_eq "$((before_repairs + 1))" "$(wc -l < "$fixture/repairs")" 'a missing build files a repair for its known build'
assert_eq "$attempts" "$(wc -l < "$fixture/browser-calls")" 'a missing build does not launch a browser'
OGM_QA_ROOT=$fixture/missing-build-state "$repo/ops/bin/ogm-qa-game-health-queue" --repo "$fixture/checkout"
assert_eq 0 "$(find "$fixture/missing-build-state/game-health-requests" -type f | wc -l)" 'an unchanged missing build is not requeued'
assert_eq 1 "$(grep -c 'P0 game health failed:' "$fixture/missing-build-attention")" 'the missing build alerts once'
python3 - "$fixture/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
with sqlite3.connect(sys.argv[1]) as db: db.execute("update branches set latest_build_id = null where game_id = 'g1'")
PY
before_repairs=$(wc -l < "$fixture/repairs")
rc=0
OGM_QA_ROOT=$fixture/no-build-state OGM_QA_ATTENTION=$fixture/no-build-attention \
  "$OGM_QA_GAME_HEALTH" --repo "$fixture/checkout" > "$fixture/no-build" || rc=$?
assert_eq 1 "$rc" 'a released game with no build is a reported failure'
assert_eq "$((before_repairs + 1))" "$(wc -l < "$fixture/repairs")" 'an absent build still opens a repair'
assert_grep 'g1 blobs missing-build unavailable' "$fixture/repairs"

mkdir -p "$fixture/interrupted/game-health-repairs"
python3 - "$fixture/interrupted/game-health-repairs/g1.json" <<'PY'
import json, pathlib, sys
pathlib.Path(sys.argv[1]).write_text(json.dumps({'game':'g1', 'slug':'blobs', 'build':'b1', 'release':'',
  'phase':'live', 'details':'blobs player/iphone: interrupted failure', 'marker':'[health-incident:' + 'a' * 64 + ']'}))
PY
OGM_QA_ROOT=$fixture/interrupted OGM_QA_ATTENTION=$fixture/interrupted-attention \
  "$OGM_QA_GAME_HEALTH" --repo "$fixture/checkout" --game blobs --build b1 > "$fixture/interrupted-log"
assert_eq 1 "$(grep -c 'interrupted failure' "$fixture/interrupted-attention")" 'an interrupted alert survives a superseded build'

cat > "$fixture/pending-health" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$FIXTURE/drain-calls"
[[ " $* " != *' --game stuck '* ]] || exit 75
SH
chmod +x "$fixture/pending-health"
OGM_QA_ROOT=$fixture/drain-state "$repo/ops/bin/ogm-qa-game-health-queue" --repo "$fixture/checkout" --game stuck --build b1
OGM_QA_ROOT=$fixture/drain-state "$repo/ops/bin/ogm-qa-game-health-queue" --repo "$fixture/checkout" --game next --build b2
rc=0
OGM_QA_ROOT=$fixture/drain-state OGM_QA_GAME_HEALTH=$fixture/pending-health \
  "$repo/ops/bin/ogm-qa-game-health-drain" --repo "$fixture/checkout" > "$fixture/drain" || rc=$?
assert_eq 75 "$rc" 'a pending request stays retryable'
assert_grep '--game next --build b2' "$fixture/drain-calls"
assert_eq 1 "$(find "$fixture/drain-state/game-health-requests" -type f | wc -l)" 'a pending game does not block later requests'
cat > "$fixture/slow-browser" <<'SH'
#!/usr/bin/env bash
[[ ${OGM_QA_SINGLE_BROWSER:-} == 1 ]] || exit 3
[[ ${OGM_QA_BROWSER_CACHE:-} == 1 ]] || exit 4
printf 'start %s\n' "$1" >> "$SLOW_LOG"
sleep 1
printf 'end %s\n' "$1" >> "$SLOW_LOG"
SH
chmod +x "$fixture/slow-browser"
node --input-type=module - "$repo" "$fixture" <<'JS'
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
const [repo, fixture] = process.argv.slice(2);
const moduleUrl = pathToFileURL(`${repo}/ops/bin/game-health-browser.ts`).href;
const script = `import { runHealthBrowser } from ${JSON.stringify(moduleUrl)};
  runHealthBrowser([process.argv[1]], [process.argv[2]], process.argv[3]);`;
const env = { ...process.env, OGM_QA_ROOT: `${fixture}/state`, SLOW_LOG: `${fixture}/slow-log` };
const start = (label) => spawn(process.execPath, ['--input-type=module', '-e', script, `${fixture}/slow-browser`, label, fixture], { env, stdio: 'ignore' });
const first = start('one');
for (let n = 0; n < 200 && !existsSync(env.SLOW_LOG); n++) await delay(20);
assert.ok(existsSync(env.SLOW_LOG), 'first browser started');
const firstExit = once(first, 'exit');
first.kill('SIGKILL');
await firstExit;
const second = start('two');
const [code] = await once(second, 'exit');
assert.equal(code, 0);
assert.equal(readFileSync(env.SLOW_LOG, 'utf8'), 'start one\nend one\nstart two\nend two\n');
JS
node --input-type=module - "$repo" <<'JS'
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
const { healthIdentity } = await import(pathToFileURL(`${process.argv[2]}/ops/bin/game-health-state.ts`));
delete process.env.OGM_QA_HEALTH_IDENTITY_CMD;
let version = 'b'.repeat(40);
let apiVersion = 'c'.repeat(40);
const server = createServer((req, res) => {
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(req.url === '/ogm-build.json' ? { sha: 'a'.repeat(40) } : { service: 'games-host', version }));
});
const api = createServer((req, res) => {
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ service: 'api', version: apiVersion }));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
await new Promise((resolve) => api.listen(0, '127.0.0.1', resolve));
try {
  const port = server.address().port;
  process.env.OGM_QA_APP_ORIGIN = `http://127.0.0.1:${port}`;
  process.env.OGM_GAMES_PORT = String(port);
  process.env.OGM_API_PORT = String(api.address().port);
  assert.equal(await healthIdentity(), `${'a'.repeat(40)} ${'b'.repeat(40)} ${'c'.repeat(40)}`);
  apiVersion = 'd'.repeat(40);
  assert.equal(await healthIdentity(), `${'a'.repeat(40)} ${'b'.repeat(40)} ${'d'.repeat(40)}`,
    'an API-only deployment changes the health identity');
  version = 'unknown';
  await assert.rejects(healthIdentity(), /identity unavailable/);
  process.env.OGM_QA_APP_ORIGIN = 'https://weaver.makeopen.games.';
  process.env.OGM_QA_ALLOW_PUBLIC = '1';
  let requests = 0;
  globalThis.fetch = async () => { requests++; throw new Error('unexpected request'); };
  await assert.rejects(healthIdentity(), /QA refuses the public app/);
  assert.equal(requests, 0, 'a forbidden public host is rejected before any request');
} finally {
  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => api.close(resolve));
}
JS
node --input-type=module - "$repo" "$fixture" <<'JS'
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const [repo, fixture] = process.argv.slice(2);
const { HealthState } = await import(pathToFileURL(`${repo}/ops/bin/game-health-state.ts`));
process.env.OGM_QA_ROOT = `${fixture}/generation-race`;
const oldIdentity = `${'a'.repeat(40)} ${'c'.repeat(40)}`;
const newIdentity = `${'b'.repeat(40)} ${'c'.repeat(40)}`;
const key = { game: 'g', build: 'b', release: '', role: 'player', device: 'iphone' };
const current = new HealthState(newIdentity);
current.save(key, { status: 'failed', details: 'game failure' });
try { new HealthState(oldIdentity, { readOnly: true }); } catch {}
assert.equal(new HealthState(newIdentity).result(key)?.status, 'failed',
  'a delayed preflight cannot replace the newer deployment generation');
JS
printf 'qa-game-health-queue: ok\n'
