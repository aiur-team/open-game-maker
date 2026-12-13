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
const { existsSync, writeFileSync } = require('node:fs');
const arg = (flag) => process.argv[process.argv.indexOf(flag) + 1];
const role = arg('--role');
const playerIphone = role === 'player' && arg('--device') === 'iphone';
if (playerIphone && process.env.MOVED_POINTER) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(process.env.STATE + '/db/ogm.sqlite3');
  db.prepare("update games set published_release_id = ? where id = 'g1'").run(process.env.MOVED_POINTER);
  db.close();
}
const firstAttempt = process.env.STATE + '/first-confirmation-attempt';
const retryTransportFailure = !!(playerIphone && process.env.RETRY_TRANSPORT_FAILED && existsSync(firstAttempt));
if (playerIphone && process.env.RETRY_TRANSPORT_FAILED && !retryTransportFailure) writeFileSync(firstAttempt, arg('--out'));
const firstFault = process.env.STATE + '/first-fault';
const changedFault = playerIphone && process.env.RETRY_GAME_FAULT && existsSync(firstFault);
if (playerIphone && process.env.RETRY_GAME_FAULT) writeFileSync(firstFault, '');
let failures = [];
if (role === 'maker' && process.env.MIXED_FAILURE) failures = ['bridge error'];
else if (role !== 'player') failures = ['missing ' + role + ' session'];
else if (playerIphone) failures = [retryTransportFailure ? 'HTTP 503 https://games.example/' : process.env.HEALTH_FAILURE];
writeFileSync(arg('--out') + '/health-check.json', JSON.stringify({
  gameId: 'g1', buildId: 'fixed', actualRole: role, role, device: arg('--device'),
  observedBuild: process.env.OBSERVED_BUILD || 'fixed', observedBuildMatches: !process.env.OBSERVED_BUILD,
  observedReleaseIds: [process.env.OBSERVED_RELEASE || 'r2'],
  missingBuildFiles: playerIphone && process.env.VERIFIED_MISSING && !retryTransportFailure ? ['index.html'] : [],
  gameFrameFaults: playerIphone && process.env.GAME_FAULT ? [(changedFault ? 'c' : 'b').repeat(64)] : [],
  buildDocumentLoaded: !process.env.OBSERVED_BUILD && !process.env.VERIFIED_MISSING,
  releaseTransportFailed: process.env.TRANSPORT_FAILED === '1' || retryTransportFailure,
  sessionUserHash: (role === 'maker' ? 'b' : 'a').repeat(64), failures,
}));
process.exitCode = playerIphone && process.env.MIXED_FAILURE ? 75 : failures.length ? 1 : 0;
JS
# Health writes evidence under the selected checkout. Use a scratch checkout and symlink no production assets.
export OGM_QA_GM="node $scratch/health.cjs"
health() { "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/checkout" --game g1 --build fixed; }
rc=0
HEALTH_FAILURE='browser page timed out' health > "$scratch/health-log" || rc=$?
assert_eq 75 "$rc" 'Player startup failure keeps the release check queued'
assert_eq fixed "$(live)" 'browser startup failure keeps the release'
rc=0
HEALTH_FAILURE='inconclusive: host frame starvation (game 2 frames in 3 s)' MIXED_FAILURE=1 health > "$scratch/health-log" || rc=$?
assert_eq 75 "$rc" 'a failed maker check cannot consume a pending Player check'
assert_grep 'P0 game health failed: example maker/iphone: bridge error' "$scratch/health-log"
rc=0
HEALTH_FAILURE='bridge error' OBSERVED_BUILD=other health > "$scratch/health-log" || rc=$?
assert_eq 75 "$rc" 'wrong frame evidence keeps the release check queued'
assert_grep 'P0 game health failed: example player/iphone: bridge error' "$scratch/health-log"
assert_eq fixed "$(live)" 'wrong frame evidence cannot roll back a release'
rc=0
HEALTH_FAILURE='bridge error' OBSERVED_RELEASE=r3 health > "$scratch/health-log" || rc=$?
assert_eq 75 "$rc" 'an unexpected release identity leaves the still-live release queued'
assert_grep 'P0 game health failed: example player/iphone: bridge error' "$scratch/health-log"
assert_eq fixed "$(live)" 'a different release of the same build cannot roll back this one'
rc=0
HEALTH_FAILURE='bridge error' OBSERVED_RELEASE=r3 MOVED_POINTER=r3 health > "$scratch/health-log" || rc=$?
assert_eq 1 "$rc" 'a superseded release does not leave an obsolete confirmation queued'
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
assert_grep 'P0 game health failed: example player/iphone: HTTP 503' "$scratch/health-log"
assert_eq fixed "$(live)" 'an origin outage cannot roll back a release'
for failure in 'the shell shows Try again' 'bridge error'; do
  rc=0
  HEALTH_FAILURE="$failure" health > "$scratch/health-log" || rc=$?
  assert_eq 75 "$rc" 'a generic shell error without game evidence keeps the release check queued'
  assert_grep "P0 game health failed: example player/iphone: $failure" "$scratch/health-log"
  assert_eq fixed "$(live)" 'a generic shell error without game evidence cannot roll back a release'
done
rc=0
HEALTH_FAILURE='game asset HTTP 404: https://games.example/d/g1/fixed/redacted/main.js' health > "$scratch/health-log" || rc=$?
assert_eq 75 "$rc" 'an ambiguous asset response keeps the release check queued'
assert_grep 'P0 game health failed: example player/iphone: game asset HTTP 404' "$scratch/health-log"
assert_eq fixed "$(live)" 'an ambiguous 404 cannot roll back a release'
rc=0
HEALTH_FAILURE='game asset HTTP 404: https://games.example/d/g1/fixed/redacted/index.html' VERIFIED_MISSING=1 RETRY_TRANSPORT_FAILED=1 health > "$scratch/health-log" || rc=$?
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
HEALTH_FAILURE='the game frame reported an uncaught JavaScript error' GAME_FAULT=1 RETRY_GAME_FAULT=1 health > "$scratch/health-log" || rc=$?
assert_eq 75 "$rc" 'different frame error fingerprints keep the release check queued'
assert_grep 'P0 game health failed: example player/iphone: the game frame reported an uncaught JavaScript error' "$scratch/health-log"
assert_eq fixed "$(live)" 'different frame errors cannot confirm a rollback'
rc=0
HEALTH_FAILURE='the game frame reported an uncaught JavaScript error' GAME_FAULT=1 health > "$scratch/health-log" || rc=$?
assert_eq 1 "$rc" 'confirmed regression still reports health failure'
assert_eq good "$(live)" 'the same uncaught game error on both runs restored the good build'
assert_grep 'fixed failed r2' "$scratch/verdicts"
assert_eq $'broken candidate\nfixed live' "$(cat "$scratch/repair-delivered")" 'one report per confirmed failed build'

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
