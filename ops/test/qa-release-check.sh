#!/usr/bin/env bash
set -euo pipefail
test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"
scratch=$(mktemp -d)
server=
trap 'if [[ -n $server ]]; then kill "$server" 2>/dev/null || true; fi; rm -rf -- "$scratch"' EXIT
export OGM_ENV_DIR=$scratch/env OGM_QA_ROOT=$scratch/state OGM_QA_GAME_PLAY=$scratch/play \
  OGM_QA_GAME_REPAIR=$scratch/repair STATE=$scratch SCOPED_CHECK_STATUS=75 OGM_QA_ATTENTION=$scratch/attention
mkdir -p "$OGM_ENV_DIR" "$scratch/db"
unset OGM_GAME_RELEASE_CHECK
printf '  OGM_GAME_RELEASE_CHECK = "0"\n' > "$OGM_ENV_DIR/api.env"
env -u OGM_INTERNAL_TOKEN node "$repo/ops/bin/ogm-qa-release-check.ts" --repo "$repo" --sweep
cat > "$scratch/mock.cjs" <<'JS'
const http = require('node:http');
const { appendFileSync, existsSync, rmSync, writeFileSync } = require('node:fs');
const state = process.env.STATE;
const info = (buildId) => ({ gameId: 'g1', slug: 'example', buildId, gitSha: 'a'.repeat(40), designRev: 8 });
let live = { ...info('good'), releaseId: 'r1' };
let candidate = info('broken');
const rejected = [info('older-broken')];
let brokenDesignRev = 8;
let olderFailureAttempts = 0;
let finishOlderRetry;
const newerFailureArrived = new Promise((resolve) => { finishOlderRetry = resolve; });
const server = http.createServer(async (req, res) => {
  if (req.headers['x-ogm-internal'] !== 'test-operator') { res.writeHead(401).end(); return; }
  const send = (body) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/internal/operator/release-checks') {
    const rejectedBuildId = url.searchParams.get('rejectedBuildId');
    send({ enabled: true, artifactReleaseGate: true, candidates: candidate ? [candidate] : [],
      live: [{ ...live, reviewNeedsPlay: existsSync(state + '/review-waiting') }],
      rejected: rejectedBuildId ? rejected.filter(({ buildId }) => buildId === rejectedBuildId) : rejected.slice(-1),
      skipped: existsSync(state + '/private-review-waiting') ? [{ ...info('private'), gameId: 'g2', slug: 'private-game',
        reviewNeedsPlay: !existsSync(state + '/private-review-played'), reviewNeedsPost: existsSync(state + '/private-review-played') }] : [] });
    return;
  }
  if (req.method === 'POST' && req.url === '/internal/operator/games/g2/builds/private/prototype-review/retry') {
    appendFileSync(state + '/review-retry-attempts', 'private\n');
    if (existsSync(state + '/review-tracker-down')) { res.writeHead(503).end(); return; }
    rmSync(state + '/private-review-waiting');
    send({ state: 'posted' });
    return;
  }
  if (req.url === '/internal/operator/release-checks/backfill') {
    send({ ready: true, games: [{ ...live, releaseBuildId: live.buildId, status: 'ready' }] });
    return;
  }
  const match = /^\/internal\/operator\/games\/g1\/builds\/(\w+)\/release-check$/.exec(req.url);
  if (!match) { res.writeHead(404).end(); return; }
  const build = match[1];
  let content = '';
  for await (const chunk of req) content += chunk;
  const { result, releaseId, designRev } = JSON.parse(content);
  if (result === 'failed' && releaseId && existsSync(state + '/health-verdict-down')) {
    res.writeHead(503).end(); return;
  }
  if (build === 'policy' && result === 'passed' && designRev === 8) {
    const settled = state + '/policy-refused';
    if (!existsSync(settled)) { writeFileSync(settled, ''); res.writeHead(503).end(); return; }
    send({ publishResult: 'failed', buildId: build });
    return;
  }
  if (build === 'broken' && result === 'failed' && existsSync(state + '/design-changed-on-verdict')) {
    candidate = { ...candidate, designRev: ++brokenDesignRev };
    rmSync(state + '/design-changed-on-verdict');
    send({ publishResult: 'pending', buildId: build });
    return;
  }
  if (build === 'spool' && result === 'failed') {
    if (designRev === 8) {
      if (++olderFailureAttempts === 1) { res.writeHead(503).end(); return; }
      await newerFailureArrived;
      send({ publishResult: 'skipped', buildId: build });
    } else {
      send({ publishResult: 'failed', buildId: build });
      finishOlderRetry();
    }
    return;
  }
  if (!releaseId && designRev !== (build === 'broken' ? brokenDesignRev : 8)) { res.writeHead(409).end(); return; }
  appendFileSync(state + '/verdicts', [build, result, releaseId].filter(Boolean).join(' ') + '\n');
  if (result === 'failed') {
    if (build === candidate?.buildId) { rejected.push(candidate); candidate = info('fixed'); }
    if (releaseId === 'r2' && live.releaseId === releaseId) live = { ...info('good'), releaseId: 'r1' };
    send({ publishResult: 'failed', buildId: build });
  } else if (build === candidate?.buildId) {
    if (existsSync(state + '/source-gate-pending')) {
      candidate = { ...candidate, playPassed: true };
      send({ publishResult: 'pending', buildId: build });
      return;
    }
    live = { ...candidate, releaseId: 'r2' };
    candidate = null;
    send({ publishResult: 'published', buildId: build, releaseId: 'r2' });
  } else { send({ publishResult: 'skipped', buildId: build }); }
});
server.listen(0, '127.0.0.1', () => writeFileSync(state + '/port', String(server.address().port)));
JS
node "$scratch/mock.cjs" &
server=$!
for _ in $(seq 1 100); do [[ -s $scratch/port ]] && break; sleep 0.02; done
printf 'OGM_API_PORT=%s\nOGM_INTERNAL_TOKEN=test-operator\nOGM_GAME_RELEASE_CHECK=false\n  OGM_GAME_RELEASE_CHECK = "true" \nOGM_ARTIFACT_RELEASE_GATE=true\nOGM_DATA_DIR=%s\n' \
  "$(cat "$scratch/port")" "$scratch/db" > "$OGM_ENV_DIR/api.env"
cat > "$scratch/play" <<'SH'
#!/usr/bin/env bash
if [[ $* == --game\ example\ --build\ fixed\ --repo\ * ]]; then
  printf '%s\n' "$4" >> "$STATE/review-plays"
  [[ -f $STATE/review-play-available ]] || exit 75
  rm "$STATE/review-waiting"
  exit 0
fi
if [[ $* == --game\ private-game\ --build\ private\ --repo\ * ]]; then
  printf '%s\n' "$4" >> "$STATE/review-plays"
  touch "$STATE/private-review-played"
  exit 0
fi
[[ $* == --release-check\ --game\ example\ --build\ *\ --release-rev\ [89]\ --repo\ * ]] || exit 64
printf '%s\n' "$5" >> "$STATE/plays"
if [[ $5 == fixed && ${SCOPED_CHECK_STATUS:-75} == 1 ]]; then exit 75; fi
exit "$SCOPED_CHECK_STATUS"
SH
cat > "$scratch/repair" <<'SH'
#!/usr/bin/env bash
[[ $1 == g1 && $2 == example ]] || exit 64
printf '%s %s\n' "$3" "$4" >> "$STATE/repair-attempts"
[[ -f $STATE/tracker-down ]] && exit 1
printf '%s %s\n' "$3" "$4" >> "$STATE/repair-delivered"
SH
chmod +x "$scratch/play" "$scratch/repair"
check() { node "$repo/ops/bin/ogm-qa-release-check.ts" --repo "$repo" "$@"; }
live() { check --inventory | node -pe 'JSON.parse(require("fs").readFileSync(0)).live[0].buildId'; }

assert_grep '"ready":true' <(check --backfill)
assert_grep '"publishResult":"pending"' <(check --game g1 --build broken)
assert_eq good "$(live)" 'an incomplete candidate keeps the old live build'
[[ ! -e $scratch/verdicts && ! -e $scratch/repair-delivered ]] || fail 'incomplete check wrote a verdict or repair'
touch "$scratch/design-changed-on-verdict"
assert_grep '"publishResult":"pending"' <(SCOPED_CHECK_STATUS=1 check --game g1 --build broken)
[[ ! -e $OGM_QA_ROOT/release-checks/failures/g1.broken.candidate-8.json && ! -e $scratch/repair-attempts ]] ||
  fail 'an obsolete design failure must neither stay queued nor file a repair'
assert_grep '"designRev":9' <(check --inventory)
touch "$scratch/tracker-down"
assert_grep '"publishResult":"failed"' <(SCOPED_CHECK_STATUS=1 check --game g1 --build broken)
assert_eq good "$(live)" 'a confirmed broken candidate keeps the old live build'
assert_eq 'broken failed' "$(cat "$scratch/verdicts")" 'broken game produced an exact failure'
[[ ! -e $scratch/repair-delivered ]] || fail 'an unavailable tracker reported success'
[[ -f $OGM_QA_ROOT/release-checks/failures/g1.broken.candidate-9.json ]] || fail 'the failed repair must remain queued'
assert_grep '"publishResult":"failed"' <(check --game g1 --build older-broken)

rm "$scratch/tracker-down"
rc=0
SCOPED_CHECK_STATUS=75 check --sweep || rc=$?
assert_eq 75 "$rc" 'the next candidate can remain pending while the repair is retried'
assert_eq 'broken candidate' "$(cat "$scratch/repair-delivered")" 'the durable failure was delivered'
touch "$scratch/source-gate-pending"
rc=0
SCOPED_CHECK_STATUS=0 check --sweep || rc=$?
assert_eq 75 "$rc" 'the source gate can leave a passing candidate pending'
assert_eq good "$(live)" 'a pending promotion leaves the previous release live'
plays=$(cat "$scratch/plays")
rm "$scratch/source-gate-pending"
check --sweep
assert_eq fixed "$(live)" 'the stored play verdict moves the live pointer once the source gate recovers'
assert_eq "$plays" "$(cat "$scratch/plays")" 'promotion retry uses the pass for the exact revision without another play'
check --sweep
assert_eq 'broken candidate' "$(cat "$scratch/repair-delivered")" 'no duplicate ticket write after delivery'

touch "$scratch/review-waiting"
check --sweep
assert_eq fixed "$(cat "$scratch/review-plays")" 'a review held after promotion gets a play'
check --sweep
assert_eq fixed "$(cat "$scratch/review-plays")" 'an inconclusive review play has a cooldown'
touch "$scratch/review-play-available"
touch -d '6 minutes ago' "$OGM_QA_ROOT/release-checks/review-play/g1"
check --sweep
check --sweep
assert_eq $'fixed\nfixed' "$(cat "$scratch/review-plays")" 'the sweep retries until the review has recorded evidence'

touch "$scratch/private-review-waiting"
check --sweep
assert_eq $'fixed\nfixed\nprivate' "$(cat "$scratch/review-plays")" 'an intentionally skipped private build gets its missing phone play'
touch -d '6 minutes ago' "$OGM_QA_ROOT/release-checks/review-play/g2"
touch "$scratch/review-tracker-down"
rc=0
check --sweep || rc=$?
assert_eq 75 "$rc" 'a review post that could not reach the tracker remains retryable'
rm "$scratch/review-tracker-down"
check --sweep
assert_eq private "$(cat "$scratch/review-retry-attempts")" 'a failed review post has a cooldown'
touch -d '6 minutes ago' "$OGM_QA_ROOT/release-checks/review-play/g2"
check --sweep
check --sweep
assert_eq $'private\nprivate' "$(cat "$scratch/review-retry-attempts")" 'stored proof retries the held review without another play'
assert_eq $'fixed\nfixed\nprivate' "$(cat "$scratch/review-plays")" 'posting existing phone evidence performs no new play'

python3 - "$scratch/db/ogm.sqlite3" <<'PY'
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
db.executescript("""
create table games (id text, slug text, delisted_at text, release_state text, published_release_id text);
create table releases (id text, game_id text, build_id text);
create table builds (id text, game_id text);
insert into games values ('g1','example',null,'released','r2');
insert into releases values ('r2','g1','fixed');
insert into builds values ('fixed','g1');
""")
PY
cat > "$scratch/health.cjs" <<'JS'
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
const arg = (flag) => process.argv[process.argv.indexOf(flag) + 1];
const role = arg('--role');
const playerIphone = role === 'player' && arg('--device') === 'iphone';
const playerAndroid = role === 'player' && arg('--device') === 'android';
const failingPlayer = playerIphone || (playerAndroid && process.env.BOTH_PLAYERS_FAIL);
appendFileSync(process.env.STATE + '/health-attempts', `${role}/${arg('--device')}\n`);
if (playerIphone && process.env.MOVED_POINTER) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(process.env.STATE + '/db/ogm.sqlite3');
  db.prepare("update games set published_release_id = ? where id = 'g1'").run(process.env.MOVED_POINTER);
  db.close();
}
const firstAttempt = process.env.STATE + '/first-confirmation-attempt';
const transportFailure = !!(playerAndroid && process.env.ANDROID_TRANSPORT_FAILED);
const inconclusive = !!(playerAndroid && process.env.ANDROID_INCONCLUSIVE);
if (playerIphone && process.env.ANDROID_TRANSPORT_FAILED) writeFileSync(firstAttempt, arg('--out'));
let failures = [];
if (role === 'maker' && process.env.MIXED_FAILURE) failures = ['bridge error'];
else if (role !== 'player') failures = ['missing ' + role + ' session'];
else if (inconclusive) failures = ['inconclusive: host frame starvation (game 2 frames in 3 s)'];
else if (transportFailure) failures = ['HTTP 503 https://games.example/'];
else if (failingPlayer && !process.env.NO_FAILURE) failures = [process.env.HEALTH_FAILURE];
writeFileSync(arg('--out') + '/health-check.json', JSON.stringify({
  gameId: 'g1', buildId: 'fixed', actualRole: role, role, device: arg('--device'),
  observedBuild: process.env.OBSERVED_BUILD || 'fixed', observedBuildMatches: !process.env.OBSERVED_BUILD,
  observedReleaseIds: [process.env.OBSERVED_RELEASE || 'r2'],
  missingBuildFiles: failingPlayer && process.env.VERIFIED_MISSING && !transportFailure ? ['index.html'] : [],
  gameFrameFaults: failingPlayer && process.env.GAME_FAULT && !inconclusive && !transportFailure
    ? [(playerAndroid && process.env.DIFFERENT_ANDROID_FAULT ? 'c' : 'b').repeat(64)] : [],
  buildDocumentLoaded: !process.env.OBSERVED_BUILD && !process.env.VERIFIED_MISSING,
  releaseTransportFailed: process.env.TRANSPORT_FAILED === '1' || transportFailure,
  sessionUserHash: (role === 'maker' ? 'b' : playerAndroid && process.env.DIFFERENT_ANDROID_SESSION ? 'c' : 'a').repeat(64), failures,
}));
process.exitCode = (playerIphone && process.env.MIXED_FAILURE) || inconclusive ? 75 : failures.length ? 1 : 0;
JS
# Health writes evidence under the selected checkout. Use a scratch checkout and symlink no production assets.
export OGM_QA_GM="node $scratch/health.cjs"
cat > "$scratch/health-identity" <<'SH'
#!/usr/bin/env bash
printf '%040x %040d %040d\n' "$PPID" 1 2
SH
chmod +x "$scratch/health-identity"
export OGM_QA_HEALTH_IDENTITY_CMD=$scratch/health-identity
health() { "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/checkout" --game g1 --build fixed; }
cat > "$scratch/stable-health-identity" <<'SH'
#!/usr/bin/env bash
printf '%040d %040d %040d\n' 1 2 3
SH
chmod +x "$scratch/stable-health-identity"
: > "$scratch/confirmation-attention"
before_repairs=$(wc -l < "$scratch/repair-delivered")
rc=0
OGM_QA_ROOT=$scratch/confirmation-state OGM_QA_ATTENTION=$scratch/confirmation-attention \
  OGM_QA_HEALTH_IDENTITY_CMD=$scratch/stable-health-identity GAME_FAULT=1 \
  HEALTH_FAILURE='the game frame reported an uncaught JavaScript error' health > "$scratch/confirmation-log" || rc=$?
assert_eq 1 "$rc" 'a single failed device reports a failure without rolling back'
assert_eq 1 "$(grep -c '^player/iphone$' "$scratch/health-attempts")" 'a failed player/device pair is not rerun to confirm a live release'
assert_eq "$((before_repairs + 1))" "$(wc -l < "$scratch/repair-delivered")" 'a single failed device opens a repair'
assert_eq 1 "$(grep -c 'P0 game health failed:' "$scratch/confirmation-attention")" 'a single failure alerts once'
assert_eq fixed "$(live)" 'a passing second device does not confirm a rollback'
attempts=$(wc -l < "$scratch/health-attempts")
rc=0
OGM_QA_ROOT=$scratch/confirmation-state OGM_QA_ATTENTION=$scratch/confirmation-attention \
  OGM_QA_HEALTH_IDENTITY_CMD=$scratch/stable-health-identity NO_FAILURE=1 health > "$scratch/confirmation-cached" || rc=$?
assert_eq 1 "$rc" 'a cached player failure remains a failure'
assert_eq "$attempts" "$(wc -l < "$scratch/health-attempts")" 'a later tick reuses both player results'
python3 - "$scratch/db/ogm.sqlite3" <<'PY'
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
db.execute("insert into releases values ('r3','g1','fixed')")
db.execute("update games set published_release_id = 'r3' where id = 'g1'")
db.commit()
PY
OGM_QA_ROOT=$scratch/confirmation-state OGM_QA_ATTENTION=$scratch/confirmation-attention \
  OGM_QA_HEALTH_IDENTITY_CMD=$scratch/stable-health-identity NO_FAILURE=1 OBSERVED_RELEASE=r3 health > "$scratch/new-release"
assert_eq "$((attempts + 6))" "$(wc -l < "$scratch/health-attempts")" 'a new release of the same build checks all pairs'
python3 - "$scratch/db/ogm.sqlite3" <<'PY'
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
db.execute("update games set published_release_id = 'r2' where id = 'g1'")
db.commit()
PY
: > "$scratch/unconfirmed-attention"
before_repairs=$(wc -l < "$scratch/repair-delivered")
rc=0
OGM_QA_ROOT=$scratch/unconfirmed-state OGM_QA_ATTENTION=$scratch/unconfirmed-attention \
  OGM_QA_HEALTH_IDENTITY_CMD=$scratch/stable-health-identity HEALTH_FAILURE='locator.tap: Timeout 30000ms exceeded.' \
  health > "$scratch/unconfirmed" || rc=$?
assert_eq 1 "$rc" 'a reported health failure without rollback proof settles without rollback'
assert_eq "$((before_repairs + 1))" "$(wc -l < "$scratch/repair-delivered")" 'an unconfirmed health failure files a repair'
attempts=$(wc -l < "$scratch/health-attempts")
rc=0
OGM_QA_ROOT=$scratch/unconfirmed-state OGM_QA_ATTENTION=$scratch/unconfirmed-attention \
  OGM_QA_HEALTH_IDENTITY_CMD=$scratch/stable-health-identity HEALTH_FAILURE='locator.tap: Timeout 30000ms exceeded.' \
  health > "$scratch/unconfirmed-retry" || rc=$?
assert_eq 1 "$rc" 'the reported failure remains settled without rerunning the failed pair'
assert_eq "$attempts" "$(wc -l < "$scratch/health-attempts")" 'an unconfirmed failure does not relaunch any browser'
assert_eq 1 "$(grep -c 'P0 game health failed:' "$scratch/unconfirmed-attention")" 'an unconfirmed failure alerts once'
rc=0
HEALTH_FAILURE='browser page timed out' health > "$scratch/health-log" || rc=$?
assert_eq 75 "$rc" 'Player startup failure keeps the release check queued'
assert_eq fixed "$(live)" 'browser startup failure keeps the release'
rc=0
HEALTH_FAILURE='inconclusive: host frame starvation (game 2 frames in 3 s)' MIXED_FAILURE=1 health > "$scratch/health-log" || rc=$?
assert_eq 75 "$rc" 'a failed maker check cannot consume a pending Player check'
assert_grep 'P0 game health failed: example maker/iphone: bridge error' "$scratch/health-log"
rc=0
before_repairs=$(wc -l < "$scratch/repair-delivered")
OGM_QA_ROOT=$scratch/wrong-build-state OGM_QA_HEALTH_IDENTITY_CMD=$scratch/stable-health-identity \
  HEALTH_FAILURE='bridge error' OBSERVED_BUILD=other health > "$scratch/health-log" || rc=$?
assert_eq 1 "$rc" 'wrong frame evidence records a failure without rollback'
assert_grep 'P0 game health failed: example player/iphone: bridge error' "$scratch/health-log"
assert_eq fixed "$(live)" 'wrong frame evidence cannot roll back a release'
assert_eq "$((before_repairs + 1))" "$(wc -l < "$scratch/repair-delivered")" 'wrong frame evidence files a repair'
attempts=$(wc -l < "$scratch/health-attempts")
rc=0
OGM_QA_ROOT=$scratch/wrong-build-state OGM_QA_HEALTH_IDENTITY_CMD=$scratch/stable-health-identity \
  HEALTH_FAILURE='bridge error' OBSERVED_BUILD=other health > "$scratch/health-log" || rc=$?
assert_eq 1 "$rc" 'a wrong-build failure remains recorded'
assert_eq "$attempts" "$(wc -l < "$scratch/health-attempts")" 'wrong-build failure does not rerun its pair'
rc=0
HEALTH_FAILURE='bridge error' OBSERVED_RELEASE=r3 health > "$scratch/health-log" || rc=$?
assert_eq 1 "$rc" 'an unexpected release identity records a failure without rollback'
assert_grep 'P0 game health failed: example player/iphone: bridge error' "$scratch/health-log"
assert_eq fixed "$(live)" 'a different release of the same build cannot roll back this one'
rc=0
HEALTH_FAILURE='bridge error' OBSERVED_RELEASE=r3 MOVED_POINTER=r3 health > "$scratch/health-log" || rc=$?
assert_eq 75 "$rc" 'a release changed during the check remains retryable without reporting stale evidence'
python3 - "$scratch/db/ogm.sqlite3" <<'PY'
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
db.execute("update games set published_release_id = 'r2' where id = 'g1'")
db.commit()
PY
rc=0
HEALTH_FAILURE='HTTP 429 https://app.example/api/v1/games/g1/published' health > "$scratch/health-log" || rc=$?
assert_eq 75 "$rc" 'inconclusive HTTP evidence stays queued even without a transport flag'
assert_eq fixed "$(live)" 'an inconclusive response cannot roll back a release'
rc=0
HEALTH_FAILURE='HTTP 503 https://games.example/' TRANSPORT_FAILED=1 health > "$scratch/health-log" || rc=$?
assert_eq 75 "$rc" 'an initial Player transport failure keeps the release check queued'
assert_grep 'example player/iphone: check incomplete: HTTP 503' "$scratch/health-log"
assert_eq fixed "$(live)" 'an origin outage cannot roll back a release'
for failure in 'the shell shows Try again' 'bridge error'; do
  rc=0
  HEALTH_FAILURE="$failure" health > "$scratch/health-log" || rc=$?
  assert_eq 1 "$rc" 'a generic shell error files a repair without rolling back the release'
  assert_grep "P0 game health failed: example player/iphone: $failure" "$scratch/health-log"
  assert_eq fixed "$(live)" 'a generic shell error without game evidence cannot roll back a release'
done
rc=0
HEALTH_FAILURE='game asset HTTP 404: https://games.example/d/g1/fixed/redacted/main.js' health > "$scratch/health-log" || rc=$?
assert_eq 1 "$rc" 'an ambiguous asset response files a repair without rolling back'
assert_grep 'P0 game health failed: example player/iphone: game asset HTTP 404' "$scratch/health-log"
assert_eq fixed "$(live)" 'an ambiguous 404 cannot roll back a release'
rc=0
HEALTH_FAILURE='game asset HTTP 404: https://games.example/d/g1/fixed/redacted/index.html' VERIFIED_MISSING=1 ANDROID_TRANSPORT_FAILED=1 health > "$scratch/health-log" || rc=$?
assert_eq 75 "$rc" 'a transport failure during confirmation keeps the rollback request queued'
assert_eq fixed "$(live)" 'an inconclusive confirmation keeps the live release'
node --input-type=module - "$repo" "$(cat "$scratch/first-confirmation-attempt")" <<'JS'
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const [repo, out] = process.argv.slice(2);
const { playerReleaseFailures } = await import(pathToFileURL(join(repo, 'ops/bin/game-health-release.ts')));
assert.deepEqual(playerReleaseFailures(join(out, 'health-check.json'), 'g1', 'fixed', 'iphone', 'r2'), ['missing asset index.html']);
JS
rc=0
HEALTH_FAILURE='the game frame reported an uncaught JavaScript error' GAME_FAULT=1 BOTH_PLAYERS_FAIL=1 DIFFERENT_ANDROID_FAULT=1 health > "$scratch/health-log" || rc=$?
assert_eq 1 "$rc" 'different frame error fingerprints remain an unconfirmed failure'
assert_grep 'P0 game health failed: example player/iphone: the game frame reported an uncaught JavaScript error' "$scratch/health-log"
assert_eq fixed "$(live)" 'different frame errors cannot confirm a rollback'
rc=0
HEALTH_FAILURE='the game frame reported an uncaught JavaScript error' GAME_FAULT=1 BOTH_PLAYERS_FAIL=1 DIFFERENT_ANDROID_SESSION=1 health > "$scratch/health-log" || rc=$?
assert_eq 1 "$rc" 'different player accounts remain an unconfirmed failure'
assert_eq fixed "$(live)" 'different player accounts cannot confirm a rollback'
before_confirmed=$(grep -c '^fixed live$' "$scratch/repair-delivered" || true)
rc=0
HEALTH_FAILURE='the game frame reported an uncaught JavaScript error' GAME_FAULT=1 BOTH_PLAYERS_FAIL=1 health > "$scratch/health-log" || rc=$?
assert_eq 1 "$rc" 'confirmed regression still reports health failure'
assert_eq good "$(live)" 'the same uncaught game error on both devices restored the good build'
assert_grep 'fixed failed r2' "$scratch/verdicts"
assert_eq "$((before_confirmed + 1))" "$(grep -c '^fixed live$' "$scratch/repair-delivered")" 'a confirmed live failure updates the repair once'

: > "$scratch/retry-confirmation-attention"
rc=0
OGM_QA_ROOT=$scratch/retry-confirmation-state OGM_QA_ATTENTION=$scratch/retry-confirmation-attention \
  OGM_QA_HEALTH_IDENTITY_CMD=$scratch/stable-health-identity GAME_FAULT=1 BOTH_PLAYERS_FAIL=1 ANDROID_INCONCLUSIVE=1 \
  HEALTH_FAILURE='the game frame reported an uncaught JavaScript error' health > "$scratch/retry-confirmation-first" || rc=$?
assert_eq 75 "$rc" 'an inconclusive confirmation stays retryable'
player_attempts=$(grep -c '^player/iphone$' "$scratch/health-attempts")
android_attempts=$(grep -c '^player/android$' "$scratch/health-attempts")
repair_attempts=$(wc -l < "$scratch/repair-delivered")
rc=0
OGM_QA_ROOT=$scratch/retry-confirmation-state OGM_QA_ATTENTION=$scratch/retry-confirmation-attention \
  OGM_QA_HEALTH_IDENTITY_CMD=$scratch/stable-health-identity GAME_FAULT=1 BOTH_PLAYERS_FAIL=1 \
  HEALTH_FAILURE='the game frame reported an uncaught JavaScript error' health > "$scratch/retry-confirmation-next" || rc=$?
assert_eq 1 "$rc" 'a later matching confirmation settles the release failure'
assert_eq "$player_attempts" "$(grep -c '^player/iphone$' "$scratch/health-attempts")" 'the failed pair is not retried'
assert_eq "$((android_attempts + 1))" "$(grep -c '^player/android$' "$scratch/health-attempts")" 'only the inconclusive pair is retried'
assert_eq "$repair_attempts" "$(wc -l < "$scratch/repair-delivered")" 'the confirmed verdict reuses the existing repair'

: > "$scratch/stale-confirmation-attention"
rc=0
OGM_QA_ROOT=$scratch/stale-confirmation-state OGM_QA_ATTENTION=$scratch/stale-confirmation-attention \
  OGM_QA_HEALTH_IDENTITY_CMD=$scratch/stable-health-identity GAME_FAULT=1 BOTH_PLAYERS_FAIL=1 ANDROID_INCONCLUSIVE=1 \
  HEALTH_FAILURE='the game frame reported an uncaught JavaScript error' health > "$scratch/stale-confirmation-first" || rc=$?
assert_eq 75 "$rc" 'an inconclusive second device remains retryable'
python3 - "$scratch/stale-confirmation-state/game-health-results" <<'PY'
import json, pathlib, sys
for path in pathlib.Path(sys.argv[1]).glob('pair-*.json'):
    value = json.loads(path.read_text())
    if value.get('releaseEvidence'):
        value['checkedAt'] -= 31 * 60 * 1000
        path.write_text(json.dumps(value))
PY
verdicts=$(grep -c '^fixed failed r2$' "$scratch/verdicts" || true)
rc=0
OGM_QA_ROOT=$scratch/stale-confirmation-state OGM_QA_ATTENTION=$scratch/stale-confirmation-attention \
  OGM_QA_HEALTH_IDENTITY_CMD=$scratch/stable-health-identity GAME_FAULT=1 BOTH_PLAYERS_FAIL=1 \
  HEALTH_FAILURE='the game frame reported an uncaught JavaScript error' health > "$scratch/stale-confirmation-next" || rc=$?
assert_eq 1 "$rc" 'a later independent failure stays recorded'
assert_eq "$verdicts" "$(grep -c '^fixed failed r2$' "$scratch/verdicts" || true)" 'old failure evidence cannot confirm a rollback'

: > "$scratch/verdict-attention"
touch "$scratch/health-verdict-down"
rc=0
OGM_QA_ROOT=$scratch/verdict-state OGM_QA_ATTENTION=$scratch/verdict-attention \
  OGM_QA_HEALTH_IDENTITY_CMD=$scratch/stable-health-identity GAME_FAULT=1 BOTH_PLAYERS_FAIL=1 \
  HEALTH_FAILURE='the game frame reported an uncaught JavaScript error' health > "$scratch/verdict-down-log" || rc=$?
assert_eq 75 "$rc" 'a release API outage keeps the confirmed verdict retryable'
player_attempts=$(grep -c '^player/iphone$' "$scratch/health-attempts")
repair_attempts=$(wc -l < "$scratch/repair-delivered")
verdicts=$(grep -c '^fixed failed r2$' "$scratch/verdicts" || true)
rm -- "$scratch/health-verdict-down"
OGM_QA_ROOT=$scratch/verdict-state OGM_QA_HEALTH_IDENTITY_CMD=$scratch/stable-health-identity \
  check --sweep > "$scratch/verdict-sweep-log"
assert_eq "$((verdicts + 1))" "$(grep -c '^fixed failed r2$' "$scratch/verdicts")" 'the independent release sweep delivers the pending verdict'
assert_eq "$repair_attempts" "$(wc -l < "$scratch/repair-delivered")" 'the independent sweep reuses the existing repair'
repair_attempts=$(wc -l < "$scratch/repair-delivered")
rc=0
OGM_QA_ROOT=$scratch/verdict-state OGM_QA_ATTENTION=$scratch/verdict-attention \
  OGM_QA_HEALTH_IDENTITY_CMD=$scratch/stable-health-identity GAME_FAULT=1 \
  HEALTH_FAILURE='the game frame reported an uncaught JavaScript error' health > "$scratch/verdict-retry-log" || rc=$?
assert_eq 1 "$rc" 'a delivered release verdict retains the game failure status'
assert_eq "$player_attempts" "$(grep -c '^player/iphone$' "$scratch/health-attempts")" 'retrying the release verdict never reruns its failed browser pair'
assert_eq "$repair_attempts" "$(wc -l < "$scratch/repair-delivered")" 'the release verdict reuses the delivered game repair'
assert_eq 1 "$(grep -c 'P0 game health failed:' "$scratch/verdict-attention")" 'release verdict retry does not repeat attention'

touch "$scratch/tracker-down"
OGM_QA_ROOT=$scratch/spool-state node --input-type=module - "$repo" <<'JS'
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = process.argv[2];
const { ReleaseCheckHost, readApiEnv } = await import(pathToFileURL(join(repo, 'ops/bin/release-check-host.ts')));
const host = new ReleaseCheckHost(repo, readApiEnv());
const build = { gameId: 'g1', slug: 'example', buildId: 'spool' };
await assert.rejects(host.failure({ ...build, designRev: 8 }), /HTTP 503/);
const retry = host.retryFailures();
assert.equal((await host.failure({ ...build, designRev: 9 })).publishResult, 'failed');
assert.equal(await retry, true);
const dir = join(host.state, 'failures');
const retained = readdirSync(dir).map((entry) => JSON.parse(readFileSync(join(dir, entry), 'utf8')));
assert.deepEqual(retained, [{ ...build, designRev: 9 }]);
JS
SCOPED_CHECK_STATUS=0 OGM_QA_ROOT=$scratch/policy-state node --input-type=module - "$repo" "$scratch" <<'JS'
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [repo, scratch] = process.argv.slice(2);
const { ReleaseCheckHost, readApiEnv } = await import(pathToFileURL(join(repo, 'ops/bin/release-check-host.ts')));
const host = new ReleaseCheckHost(repo, readApiEnv());
const build = { gameId: 'g1', slug: 'example', buildId: 'policy', designRev: 8 };
await assert.rejects(host.check(build), /HTTP 503/);
assert.equal(await host.retryFailures(), false, 'a refused release remains queued while repair delivery is unavailable');
rmSync(join(scratch, 'tracker-down'));
assert.equal(await host.retryFailures(), true);
assert.deepEqual(readdirSync(join(host.state, 'failures')), []);
assert.equal(await host.retryFailures(), true);
assert.equal(readFileSync(join(scratch, 'plays'), 'utf8').match(/^policy$/gm)?.length, 1);
assert.equal(readFileSync(join(scratch, 'repair-delivered'), 'utf8').match(/^policy promotion$/gm)?.length, 1);
JS
echo 'qa-release-check: ok'
