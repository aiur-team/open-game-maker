#!/usr/bin/env bash
set -euo pipefail
test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
mkdir -p "$scratch/repo"
python3 - "$scratch/db" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1])
c.execute('create table games (id text, slug text, delisted_at text, release_state text)')
c.execute('create table builds (id text, game_id text, status text, created_at text)')
c.execute('create table branches (game_id text, name text, latest_build_id text)')
c.execute("insert into games values ('g1', 'blobs', null, 'released')")
c.execute("insert into games values ('g2', null, null, 'released')")
c.execute("insert into games values ('g3', 'soon', null, 'coming_soon')")
c.execute("insert into builds values ('b1', 'g1', 'tested', '2026-01-01')")
c.execute("insert into builds values ('b2', 'g2', 'tested', '2026-01-01')")
c.execute("insert into builds values ('draft', 'g1', 'tested', '2026-02-01')")
c.execute("insert into branches values ('g1', 'main', 'b1')")
c.execute("insert into branches values ('g2', 'main', 'b2')")
c.commit()
PY
cat > "$scratch/gm" <<'GM'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$CALLS"
role=$6 device=$8 out=${10}
if [[ $role == player && $device == android && ${STARVED_ONCE:-} == 1 && ! -e $STARVED_MARKER ]]; then
  touch "$STARVED_MARKER"
  printf '{"failures":["inconclusive: host frame control failed or fell below 20 fps"]}\n' > "$out/health-check.json"
  exit 75
fi
if [[ $role == player && $device == android && ${STARVED:-} == 1 ]]; then
  printf '{"failures":["inconclusive: host frame control failed or fell below 20 fps"]}\n' > "$out/health-check.json"
  exit 75
fi
if [[ $role == player && $device == iphone && ${GAME_STARVED:-} == 1 ]]; then
  printf '{"failures":["locator.tap: Timeout 30000ms exceeded.","inconclusive: host frame starvation (game 0 frames in 3 s)"]}\n' > "$out/health-check.json"
  exit 75
fi
if [[ $role == player && $device == android && ${CAPTURE_STARVED:-} == 1 ]]; then
  printf '{"failures":["game did not reach a ready first frame","inconclusive: host capture starvation (11 canvas captures timed out)"]}\n' > "$out/health-check.json"
  exit 75
fi
if [[ $role == player && $device == iphone && ${RESTARTED:-} == 1 ]]; then
  printf '{"failures":["inconclusive-host: API restarted during the check (up since 2026-12-10T11:46:20.000Z)","HTTP 502 https://app.example/api/v1/games/g1"]}\n' > "$out/health-check.json"
  exit 75
fi
if [[ $role == player && $device == android && ${DNS_FAIL:-} == 1 ]]; then
  printf '{"failures":["public games host DNS unavailable"]}\n' > "$out/health-check.json"
  exit 1
fi
if [[ " ${MISSING_ROLES:-} " == *" $role "* ]]; then
  printf '{"failures":["missing %s session"]}\n' "$role" > "$out/health-check.json"
  exit 1
fi
if [[ $role == player && ${NO_INVITE:-} == 1 ]]; then
  printf -v hash '%064d' 0
  hash=${hash//0/b}
  if [[ ${EXTRA_FAILURE:-} == 1 ]]; then
    printf '{"sessionUserHash":"%s","missingQaInvite":true,"failures":["session is not the requested player for this game","HTTP 403 https://app.example/api/v1/games/g1","HTTP 504 https://app.example/all"]}\n' "$hash" > "$out/health-check.json"
  elif [[ ${CROSS_ORIGIN:-} == 1 ]]; then
    printf '{"sessionUserHash":"%s","missingQaInvite":true,"failures":["session is not the requested player for this game","HTTP 403 https://app.example/api/v1/games/g1","HTTP 401 https://other.example/api/v1/jobs"]}\n' "$hash" > "$out/health-check.json"
  elif [[ ${BACKGROUND_DENIAL:-} == 1 ]]; then
    printf '{"sessionUserHash":"%s","missingQaInvite":true,"failures":["session is not the requested player for this game","HTTP 403 https://app.example/api/v1/games/g1","HTTP 403 https://app.example/api/v1/me/commands","HTTP 401 https://app.example/api/v1/me/core-commands","HTTP 401 https://app.example/api/v1/me/executor/thread","HTTP 401 https://app.example/api/v1/jobs"]}\n' "$hash" > "$out/health-check.json"
  else
    printf '{"sessionUserHash":"%s","missingQaInvite":true,"failures":["session is not the requested player for this game","HTTP 403 https://app.example/api/v1/games/g1"]}\n' "$hash" > "$out/health-check.json"
  fi
  exit "${NO_INVITE_EXIT:-1}"
fi
if [[ $role == maker && ${MAKER_NO_INVITE:-} == 1 ]]; then
  user_hash=$(printf '%s' maker | sha256sum | cut -d ' ' -f1)
  printf '{"sessionUserHash":"%s","missingQaInvite":true,"failures":["session is not the requested maker for this game","HTTP 403 https://app.example/api/v1/games/g1"]}\n' "$user_hash" > "$out/health-check.json"
  exit 1
fi
if [[ $role == player && ${TIMEOUT:-} == 1 ]]; then
  if [[ ${FAIL:-} == 1 && $device == iphone ]]; then
    printf '{"failures":["health check exceeded its browser deadline","bridge error"]}\n' > "$out/health-check.json"
  elif [[ ${DEADLINE:-} == 1 ]]; then
    printf '{"failures":["health check exceeded its browser deadline","locator.tap: Target page, context or browser has been closed"]}\n' > "$out/health-check.json"
  else
    printf '{"failures":["no free capture slot after 90000 ms"]}\n' > "$out/health-check.json"
  fi
  exit 1
fi
if [[ $role == player && ${CLOSED:-} == 1 ]]; then
  printf '{"failures":["locator.tap: Target page, context or browser has been closed"]}\n' > "$out/health-check.json"
  exit 1
fi
if [[ $role == player && $device == iphone && ${FAIL:-} == 1 ]]; then
  printf '{"failures":["bridge error"]}\n' > "$out/health-check.json"
  exit 1
fi
case $role in player) digit=b ;; maker) digit=c ;; admin) digit=d ;; esac
[[ ${SAME_ACCOUNT:-} != 1 || $role != maker ]] || digit=b
printf -v hash '%064d' 0
hash=${hash//0/$digit}
scale=2.75
[[ $device != iphone ]] || scale=1
printf '{"failures":[],"actualRole":"%s","sessionUserHash":"%s","emulatedDeviceScaleFactor":%s}\n' "$role" "$hash" "$scale" > "$out/health-check.json"
GM
chmod +x "$scratch/gm"
mkdir -p "$scratch/env"
cat > "$scratch/identity" <<'SH'
#!/usr/bin/env bash
printf '%040x %040d %040d\n' "$PPID" 1 2
SH
cat > "$scratch/repair" <<'SH'
#!/usr/bin/env bash
exit 0
SH
chmod +x "$scratch/identity" "$scratch/repair"
export OGM_QA_GM=$scratch/gm CALLS=$scratch/calls OGM_ENV_DIR=$scratch/env OGM_QA_ROOT=$scratch/qa
export OGM_QA_HEALTH_IDENTITY_CMD=$scratch/identity OGM_QA_GAME_REPAIR=$scratch/repair
"$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --attention "$scratch/attention" > "$scratch/out"
assert_eq 12 "$(wc -l < "$scratch/calls")" 'every account type and browser is checked, including games with no slug'
assert_grep 'blobs player/iphone: ok (emulated DPR: 1; session role: player)' "$scratch/out"
if grep -q -- '--role owner' "$scratch/calls"; then fail 'no owner leg: there is no read-only QA account'; fi
assert_grep 'blobs maker/android: ok (emulated DPR: 2.75; session role: maker)' "$scratch/out"
assert_grep 'blobs admin/iphone: ok (emulated DPR: 1; session role: admin)' "$scratch/out"
assert_grep 'g2 admin/android: ok' "$scratch/out"
if grep -Fq 'family' "$scratch/calls"; then fail 'no family leg remains'; fi
cat > "$scratch/high-load.cjs" <<'JS'
const os = require('node:os');
os.loadavg = () => [90, 90, 90];
require('node:module').syncBuiltinESMExports();
JS
: > "$scratch/calls"
NODE_OPTIONS="--require=$scratch/high-load.cjs" STARVED_ONCE=1 STARVED_MARKER="$scratch/starved" \
  "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out"
assert_eq 7 "$(wc -l < "$scratch/calls")" 'a load-starved leg is retried exactly once'
assert_grep 'blobs player/android: ok' "$scratch/out"

# A persistent starvation stays inconclusive after one retry; it never becomes a pass.
: > "$scratch/calls"
set +e
NODE_OPTIONS="--require=$scratch/high-load.cjs" STARVED=1 \
  "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out"
rc=$?
set -e
assert_eq 75 "$rc" 'persistent starvation remains inconclusive'
assert_eq 7 "$(wc -l < "$scratch/calls")" 'persistent starvation is retried only once'
assert_grep 'first evidence' "$scratch/out"

set +e
STARVED=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out"
rc=$?
set -e
assert_eq 75 "$rc" 'host starvation makes the matrix inconclusive'
assert_grep 'player/android: inconclusive: inconclusive: host frame control' "$scratch/out"
if [[ -f $scratch/attention ]] && grep -Fq 'P0 game health failed:' "$scratch/attention"; then fail 'host starvation must not produce a P0'; fi
set +e
GAME_STARVED=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out"
rc=$?
set -e
assert_eq 75 "$rc" 'a starved game frame behind a tap timeout makes the matrix inconclusive'
assert_grep 'player/iphone: inconclusive: locator.tap: Timeout 30000ms exceeded.; inconclusive: host frame starvation (game 0 frames in 3 s)' "$scratch/out"
if [[ -f $scratch/attention ]] && grep -Fq 'P0 game health failed:' "$scratch/attention"; then fail 'game frame starvation must not produce a P0'; fi
set +e
CAPTURE_STARVED=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out"
rc=$?
set -e
assert_eq 75 "$rc" 'a drawing game whose canvas captures all timed out makes the matrix inconclusive'
assert_grep 'player/android: inconclusive: game did not reach a ready first frame; inconclusive: host capture starvation (11 canvas captures timed out)' "$scratch/out"
if [[ -f $scratch/attention ]] && grep -Fq 'P0 game health failed:' "$scratch/attention"; then fail 'capture starvation must not produce a P0'; fi
set +e
RESTARTED=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out"
rc=$?
set -e
assert_eq 75 "$rc" 'a check that failed across an API restart makes the matrix inconclusive (#2377)'
assert_grep 'player/iphone: inconclusive-host: API restarted during the check (up since 2026-12-10T11:46:20.000Z); HTTP 502' "$scratch/out"
if [[ -f $scratch/attention ]] && grep -Fq 'P0 game health failed:' "$scratch/attention"; then fail 'an API restart must not produce a P0'; fi
set +e
STARVED=1 FAIL=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out"
rc=$?
set -e
assert_eq 75 "$rc" 'host starvation remains retryable alongside a game failure'
assert_grep 'P0 game health failed: blobs player/iphone: bridge error' "$scratch/out"
: > "$scratch/attention"
assert_grep 'qa health-check g1 b1' "$scratch/calls"
# Maker and admin accounts exist only once an operator provisions them; until then their legs are skipped, not alarms.
MISSING_ROLES='maker admin' "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out"
assert_grep 'blobs maker/iphone: skipped (maker QA session is not provisioned)' "$scratch/out"
assert_grep 'blobs admin/android: skipped (admin QA session is not provisioned)' "$scratch/out"
assert_grep 'exit=0 qa-game-health' "$scratch/out"
set +e
MISSING_ROLES=player "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out"
rc=$?
set -e
assert_eq 2 "$rc" 'the player leg always runs: a missing player session leaves the matrix incomplete'
NO_INVITE=1 BACKGROUND_DENIAL=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out" || [[ $? == 3 ]]
assert_grep 'blobs: skipped (no QA invite)' "$scratch/out"
NO_INVITE=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out" || [[ $? == 3 ]]
if grep -Fq 'skipped (no QA invite)' "$scratch/out"; then fail 'no-access game was reported twice'; fi
assert_grep 'blobs: health matrix incomplete (no QA invite)' "$scratch/out"
assert_grep 'exit=3 qa-game-health' "$scratch/out"
"$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out"
NO_INVITE=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out" || [[ $? == 3 ]]
assert_grep 'blobs: skipped (no QA invite)' "$scratch/out"
set +e
NO_INVITE=1 NO_INVITE_EXIT=2 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out"
rc=$?
set -e
assert_eq 2 "$rc" 'a failed check must not be treated as a skip'
if grep -Fq 'player/iphone: skipped' "$scratch/out"; then fail 'unexpected subprocess exit was skipped'; fi
set +e
NO_INVITE=1 SAME_ACCOUNT=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out"
rc=$?
set -e
assert_eq 2 "$rc" 'a skipped player still participates in distinct-account validation'
MAKER_NO_INVITE=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out" || [[ $? == 3 ]]
if grep -Fq 'P0 game health failed:' "$scratch/attention"; then fail 'no-access game must not produce a P0 alert'; fi
assert_eq 2 "$(grep -c 'Game health no access: blobs' "$scratch/attention")" 'no-access notice is rearmed only after access returns'
rm -f "$OGM_QA_ROOT/missing-invites/g1"
: > "$scratch/attention"
NO_INVITE=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/concurrent-1" &
first=$!
NO_INVITE=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/concurrent-2" &
second=$!
wait "$first" || [[ $? == 3 ]]
wait "$second" || [[ $? == 3 ]]
assert_eq 1 "$(grep -c 'Game health no access: blobs' "$scratch/attention")" 'concurrent runs emit one notice'
set +e
NO_INVITE=1 EXTRA_FAILURE=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out"
rc=$?
set -e
assert_eq 2 "$rc" 'an access denial alongside an HTTP outage remains incomplete'
set +e
NO_INVITE=1 CROSS_ORIGIN=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out"
rc=$?
set -e
assert_eq 2 "$rc" 'a denial on another origin remains incomplete'
set +e
TIMEOUT=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out"
rc=$?
set -e
assert_eq 2 "$rc" 'capacity timeout is incomplete, not a broken game'
assert_grep 'player/iphone: check incomplete: no free capture slot' "$scratch/out"
set +e
DNS_FAIL=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out"
rc=$?
set -e
assert_eq 2 "$rc" 'public DNS failure is incomplete, not a broken game'
assert_grep 'player/android: check incomplete: public games host DNS unavailable' "$scratch/out"
set +e
TIMEOUT=1 DEADLINE=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out"
rc=$?
set -e
assert_eq 2 "$rc" 'browser deadline and its closure are incomplete, not a broken game'
set +e
CLOSED=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out"
rc=$?
set -e
assert_eq 2 "$rc" 'locator closure without a deadline is incomplete, not a broken game'
set +e
TIMEOUT=1 FAIL=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out"
rc=$?
set -e
assert_eq 2 "$rc" 'a timeout remains retryable alongside a game failure'
assert_grep 'health check exceeded its browser deadline; bridge error' "$scratch/out"
set +e
SAME_ACCOUNT=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --attention "$scratch/attention" > "$scratch/out"
rc=$?
set -e
assert_eq 2 "$rc" 'same account makes the role matrix incomplete'
assert_grep 'two role legs use the same account' "$scratch/out"
: > "$scratch/calls"
OGM_QA_HEALTH_HOLDS=blobs "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --build absent --attention "$scratch/attention" > "$scratch/out"
assert_grep 'blobs: health check skipped (on hold)' "$scratch/out"
[[ ! -s "$scratch/calls" ]] || fail 'held game must not launch a check'
: > "$scratch/calls"
"$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game blobs --build b1 --attention "$scratch/attention" > "$scratch/out"
assert_eq 6 "$(wc -l < "$scratch/calls")" 'a publish checks only the selected game'
assert_eq 2 "$(grep -c -- '--expect-build' "$scratch/calls")" 'both Player devices must open the published build'
: > "$scratch/calls"
"$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --game soon --build b1 --attention "$scratch/attention" > "$scratch/out"
assert_grep 'coming-soon game: health check deferred until activation' "$scratch/out"
[[ ! -s "$scratch/calls" ]] || fail 'coming-soon publish must not launch a player check'
set +e
FAIL=1 "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" --attention "$scratch/attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'one broken role and browser fails the run'
assert_grep 'P0 game health failed: blobs player/iphone: bridge error; session role: unknown; evidence' "$scratch/attention"
assert_grep 'exit=1 qa-game-health' "$scratch/out"
set +e
"$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/missing" --attention "$scratch/attention" > "$scratch/out"
rc=$?
set -e
assert_eq 2 "$rc" 'an inaccessible database fails the run'
assert_grep 'Game health check incomplete: Error' "$scratch/attention"
mkdir -p "$scratch/no-config"
set +e
OGM_ENV_DIR="$scratch/no-config" OGM_QA_ROOT="$scratch/no-config" "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/repo" --db "$scratch/db" > "$scratch/out" 2>&1
rc=$?
set -e
assert_eq 2 "$rc" 'missing Executor notification configuration fails closed'
assert_grep 'Executor attention destination is not configured' "$scratch/out"
printf 'qa-game-health: ok\n'
