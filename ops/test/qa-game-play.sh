#!/usr/bin/env bash
# ogm-qa-game-play against a scratch database and a fake gm (#1272): each live build is played
# once, QA games are skipped, --game plays one game, and a game that does not play exits 1 with one attention line naming
# its failures, the bridge messages it got, and where its stills are. A missing report is a check problem.

set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export OGM_QA_ROOT=$scratch/qa-default OGM_QA_LOAD_MAX=0 OGM_QA_LOAD_WAIT_SEC=0
check=$repo/ops/bin/ogm-qa-game-play
stack=$scratch/repo
mkdir -p "$stack"

db=$scratch/ogm.sqlite3
python3 - "$db" << 'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1])
c.execute("create table games (id text, slug text, delisted_at text, visibility text default 'listed', release_state text default 'released', published_release_id text)")
c.execute("create table builds (id text, game_id text, status text, created_at text, artifact text default 'present')")
c.execute('create table branches (game_id text, name text, latest_build_id text)')
c.execute('create table releases (id text, game_id text, build_id text, snapshot_id text)')
c.execute('create table override_snapshots (id text, game_id text, build_id text)')
c.executemany('insert into games (id, slug, delisted_at) values (?, ?, null)',
              [('g_ok', 'ok'), ('g_bad', 'bad'), ('g_qa', 'qa-review'), ('g_new', 'new')])
c.execute("insert into games (id, slug, delisted_at, visibility) values ('g_fam', 'fam', null, 'private')")
c.execute("insert into games (id, delisted_at, visibility) values ('g_noslug', null, 'private')")
c.executemany('insert into builds (id, game_id, status, created_at) values (?, ?, ?, ?)', [
  ('build_old', 'g_ok', 'tested', '2026-11-20'), ('build_new', 'g_ok', 'tested', '2026-11-21'),
  ('build_candidate', 'g_ok', 'tested', '2026-11-22'),
  ('build_bad', 'g_bad', 'tested', '2026-11-21'), ('build_qa', 'g_qa', 'tested', '2026-11-21'),
  ('build_queued', 'g_new', 'queued', '2026-11-21'), ('build_fam', 'g_fam', 'tested', '2026-11-21'),
  ('build_noslug', 'g_noslug', 'tested', '2026-11-21')])
c.executemany("insert into branches values (?, 'main', ?)", [
  ('g_ok', 'build_new'), ('g_bad', 'build_bad'), ('g_qa', 'build_qa'), ('g_new', 'build_queued'), ('g_fam', 'build_fam')])
c.execute("insert into releases values ('release_old', 'g_ok', 'build_old', 'snapshot_old')")
c.execute("insert into override_snapshots values ('snapshot_old', 'g_ok', 'build_old')")
c.execute("update games set published_release_id = 'release_old' where id = 'g_ok'")
c.commit()
PY

# The fake gm records its call and writes the report the real `gm qa play-check` would: g_bad is stuck on Try again.
cat > "$scratch/gm" << 'GM'
#!/usr/bin/env bash
case ${OGM_QA_ROOT:-} in
  "$OGM_TEST_SCRATCH"/*) ;;
  *) printf 'QA state escaped the test scratch directory\n' >&2; exit 70 ;;
esac
if [[ $2 == resume-check ]]; then
  printf '%s\n' "$*" >> "$OGM_TEST_CALLS.resume"
  [[ -n ${OGM_TEST_RESUME_HOST:-} ]] && { printf 'inconclusive: host frame starvation (control 19 fps)\n'; exit 75; }
  [[ -n ${OGM_TEST_RESUME_TIMEOUT:-} ]] && { printf 'timed out\n'; exit 124; }
  [[ -n ${OGM_TEST_RESUME_ERROR:-} ]] && { printf 'qa resume-check: QA session missing\n' >&2; exit 1; }
  if [[ -n ${OGM_TEST_RESUME_MIXED:-} ]]; then
    printf 'fail: simulated WebKit resume; report in /tmp/report\n'
    printf 'fail: phone: selected game did not return within 1 s after 30 s\nfail: resume check failed: browser closed\n' >&2
    exit 1
  fi
  if [[ -n ${OGM_TEST_RESUME_REPORT_ERROR:-} ]]; then
    printf 'fail: simulated WebKit resume; report unavailable\n'
    printf 'fail: could not write resume report: permission denied\n' >&2
    exit 1
  fi
  [[ -n ${OGM_TEST_RESUME_FAIL:-} ]] && { printf 'fail: phone: selected game did not return within 1 s after 30 s\n' >&2; exit 1; }
  exit 0
fi
if [[ $2 == cards-check ]]; then
  printf '%s\n' "$*" >> "$OGM_TEST_CALLS.cards"
  [[ -n ${OGM_TEST_CARDS_HOST:-} ]] && { printf 'capture slot unavailable\n'; exit 75; }
  [[ -n ${OGM_TEST_CARDS_ERROR:-} ]] && { printf 'qa cards-check: QA session missing\n' >&2; exit 1; }
  if [[ -n ${OGM_TEST_CARDS_MIXED:-} ]]; then
    [[ $(wc -l < "$OGM_TEST_CALLS.cards") -eq 1 ]] && { printf 'fail: art disappeared\n'; exit 1; } || exit 75
  fi
  [[ -n ${OGM_TEST_CARDS_FAIL:-} ]] && { printf 'fail: Dusk Helm logo: disappeared 1.2 s after it showed (loading)\n'; exit 1; }
  exit 0
fi
if [[ $2 == frame-check ]]; then
  printf '%s\n' "$*" >> "$OGM_TEST_CALLS.frames"
  [[ -n ${OGM_TEST_FRAME_HOST:-} ]] && { printf 'browser launch failed\n'; exit 75; }
  [[ -n ${OGM_TEST_FRAME_ERROR:-} ]] && { printf 'WebKit failed to launch\n' >&2; exit 1; }
  if [[ -n ${OGM_TEST_FRAME_MIXED:-} ]]; then
    [[ $(wc -l < "$OGM_TEST_CALLS.frames") -eq 1 ]] && { printf 'fail https://bare.example: refused: frame-ancestors\n'; exit 1; } || exit 75
  fi
  [[ -n ${OGM_TEST_FRAME_TIMEOUT:-} ]] && { printf 'fail https://app.example: did not load: page.goto: Timeout 30000ms exceeded.\n'; exit 1; }
  if [[ -n ${OGM_TEST_FRAME_TIMEOUT_WITH_REFUSAL:-} ]]; then
    printf 'fail https://app.example: did not load: page.goto: Timeout 30000ms exceeded.; refused: frame-ancestors\n'
    exit 1
  fi
  if [[ -n ${OGM_TEST_FRAME_TIMEOUT_WITH_REDIRECT:-} ]]; then
    printf 'fail https://app.example: did not load: page.goto: Timeout 30000ms exceeded.\nfail https://bare.example: stayed on https://bare.example instead of redirecting to https://app.example\n'
    exit 1
  fi
  [[ -n ${OGM_TEST_FRAME_FAIL:-} ]] && { printf 'fail https://bare.example: refused: frame-ancestors\n'; exit 1; }
  exit 0
fi
printf '%s\n' "$*" >> "$OGM_TEST_CALLS"
game=$3 build=$4 out=$6
[[ $game == "${OGM_TEST_SILENT:-}" ]] && exit "${OGM_TEST_SILENT_EXIT:-3}"
if [[ $game == "${OGM_TEST_BROKEN_REPORT:-}" ]]; then
  printf '%s\n' "${OGM_TEST_REPORT_BODY:-not-json}" > "$out/play-check.json"
  exit "${OGM_TEST_REPORT_EXIT:-1}"
fi
if [[ $game == "${OGM_TEST_HOST:-}" ]]; then
  printf '{"failures": ["phone: qa play-check: check/host problem: scoped build access unavailable after 4 tries"]}\n' > "$out/play-check.json"
  exit 75
fi
case_name=${OGM_TEST_REPORT_CASE:-}
if [[ $game == "${OGM_TEST_STARVED:-}" ]]; then case_name=starved; fi
# A flaky game fails its first play only; fail-then-host repeats a confirmed failure and an inconclusive retry.
flake=$OGM_TEST_CALLS.flaked
if [[ $game == "${OGM_TEST_FLAKY:-}" && ! -e $flake ]]; then
  touch "$flake"
  case_name=flaky
fi
if [[ $game == "${OGM_TEST_FAIL_THEN_HOST:-}" ]]; then
  if (( $(wc -l < "$OGM_TEST_CALLS") % 2 )); then case_name=flaky; else case_name=starved; fi
fi
if [[ $game == "${OGM_TEST_FAIL_THEN_SILENT:-}" ]]; then
  if (( $(wc -l < "$OGM_TEST_CALLS") % 2 )); then case_name=flaky; else exit 1; fi
fi
if [[ $game == g_bad ]]; then case_name=bad; fi
python3 - "$out/play-check.json" "$game" "$build" "$case_name" "${7:-}" "${9:-}" << 'PYGM'
import copy, json, subprocess, sys
path, game, build, case, release_check, revision = sys.argv[1:]
device = {'profile': 'phone', 'width': 390, 'height': 844, 'deviceScaleFactor': 1,
          'browser': 'webkit', 'isMobile': True, 'hasTouch': True}
landscape = {**device, 'profile': 'phone-landscape', 'width': 844, 'height': 390}
passing = case in ('', 'unrecorded', 'success_without_evidence', 'wrong_release_revision', 'partial_pass_phone', 'partial_pass_landscape',
                   'pass_viewport_result_failure', 'pass_viewport_failure_only', 'pass_missing_viewport',
                   'pass_swapped_dimensions', 'pass_duplicate_viewport')
verdict = 'pass' if passing else 'inconclusive-host' if case == 'starved' else 'fail'
check = {'verdict': verdict, 'device': landscape if case in ('bad', 'partial_pass_landscape') else device, 'path': []}
failure = 'bridge error' if case == 'bad' else 'inconclusive: renderer starved (software compositing)' if case == 'starved' else 'could not tap "Play"'
reason = failure
if case in ('utf16_split', 'utf16_inconsistent'):
    failure, reason = json.loads(subprocess.check_output(['node', '-e',
        "const s = 'x'.repeat(298) + '🎮' + 'z'.repeat(10); console.log(JSON.stringify([s, s.slice(0, 299) + '…']));"], text=True))
    if case == 'utf16_inconsistent': reason = reason[:-1] + 'wrong…'
if verdict == 'fail':
    check['game'] = {'step': 'tap Play', 'reason': reason, 'stills': []}
elif verdict == 'inconclusive-host':
    check['host'] = {'reason': failure, 'loadAverage': 2, 'cpus': 1, 'frameCount': 1, 'renderer': None}
report = {'gameId': game, 'buildId': build, 'build': {'gameId': game, 'buildId': build, 'corePin': None},
          'verdict': verdict, 'checks': [check], 'failures': [], 'unchecked': [], 'viewports': []}
if release_check == '--release-check' and case != 'missing_release_proof':
    report['releaseCheck'] = True
    report['designRev'] = int(revision) + (1 if case == 'wrong_release_revision' else 0)
code = {'pass': 0, 'fail': 1, 'inconclusive-host': 75}[verdict]
if passing and case not in ('partial_pass_phone', 'partial_pass_landscape', 'success_without_evidence'):
    report['checks'].append({'verdict': 'pass', 'device': landscape, 'path': []})
if case == 'game_and_host':
    report['checks'].append({'verdict': 'inconclusive-host', 'device': landscape, 'path': [],
                             'host': {'reason': 'renderer starved', 'loadAverage': 2, 'cpus': 1, 'frameCount': 1, 'renderer': None}})
for item in report['checks']:
    why = [] if item['verdict'] == 'pass' else [failure if item is check else item['host']['reason']]
    if case == 'bad': why.append('the shell shows Try again')
    report['viewports'].append({'viewport': item['device']['profile'], 'result': {'pass': 0, 'fail': 1, 'inconclusive-host': 75}[item['verdict']],
                                'gameId': game, 'buildId': build, 'build': copy.deepcopy(report['build']),
                                **copy.deepcopy(item), 'failures': why, 'unchecked': [], 'observation': {'trace': []}})
report['failures'] = [f"{item['viewport']}: {why}" for item in report['viewports'] for why in item['failures']]
if case == 'bad':
    report['viewports'][0]['observation']['trace'] = [
        {'ms': 900, 'dir': 'window', 't': 'hello', 'n': 1}, {'ms': 950, 'dir': 'out', 't': 'hello', 'n': 1},
        {'ms': 1000, 'dir': 'in', 't': 'load.progress', 'n': 65},
        {'ms': 1100, 'dir': 'in', 't': 'x\n2026-01-01T00:00:00Z forged line', 'n': 1}]
elif case in ('missing_session', 'expired_session', 'missing_setup', 'scoped_refused'):
    reasons = {'missing_session': 'missing the QA session', 'expired_session': 'the QA session expired',
               'missing_setup': 'OGM_APP_ORIGIN and OGM_GAMES_ORIGIN must be set',
               'scoped_refused': 'scoped build access refused (HTTP 401)'}
    report['checks'] = []
    report['failures'] = [f'phone: qa play-check: {reasons[case]}']
    report['viewports'] = [{'viewport': 'phone', 'result': 1, 'verdict': 'fail', 'failures': report['failures'], 'unchecked': []}]
elif case == 'wrong_game': report['gameId'] = 'other_game'
elif case == 'wrong_build': report['buildId'] = 'other_build'
elif case == 'wrong_nested_game': report['build']['gameId'] = 'other_game'
elif case == 'wrong_nested_build': report['build']['buildId'] = 'other_build'
elif case == 'missing_verdict': del report['verdict']
elif case == 'invalid_verdict': report['verdict'] = 'maybe'
elif case == 'missing_checks': del report['checks']
elif case == 'empty_checks': report['checks'] = []
elif case == 'invalid_check': report['checks'] = [{}]
elif case == 'check_verdict_mismatch': check['verdict'] = 'pass'
elif case == 'missing_game_evidence': del check['game']
elif case == 'invalid_unchecked': report['unchecked'] = [None]
elif case == 'invalid_observation': report['observation'] = {'trace': [{'dir': 'in', 'n': 1}]}
elif case == 'invalid_viewport_trace': report['viewports'][0]['observation']['trace'] = [{'dir': 'in', 't': 'hello', 'n': 'bad'}]
elif case == 'wrong_viewport_build': report['viewports'][0]['buildId'] = 'other_build'
elif case == 'success_without_evidence':
    report['checks'] = []
    report['viewports'] = []
elif case == 'fail_exit_success': code = 0
elif case == 'pass_exit_failure':
    report['verdict'] = check['verdict'] = 'pass'
    report['failures'] = []
elif case == 'pass_with_failure':
    report['verdict'] = check['verdict'] = 'pass'
    code = 0
elif case == 'fail_without_failure': report['failures'] = []
elif case == 'missing_viewports': del report['viewports']
elif case in ('empty_viewports', 'fail_missing_viewport'): report['viewports'] = []
elif case == 'pass_viewport_result_failure':
    report['viewports'][0].update(result=1, verdict='fail', failures=['bridge error'])
elif case == 'pass_viewport_failure_only': report['viewports'][0]['failures'] = ['bridge error']
elif case == 'pass_missing_viewport': report['viewports'].pop()
elif case == 'pass_swapped_dimensions':
    for item in (check, report['viewports'][0]): item['device'].update(width=844, height=390)
elif case == 'pass_duplicate_viewport': report['viewports'][1]['viewport'] = 'phone'
elif case == 'fail_viewport_result_pass': report['viewports'][0].update(result=0, verdict='pass', failures=[])
elif case == 'fail_viewport_failure_missing': report['viewports'][0]['failures'] = []
elif case == 'fail_viewport_failure_mismatch': report['viewports'][0]['failures'] = ['some other failure']
elif case == 'fail_viewport_evidence_mismatch': report['viewports'][0]['game']['reason'] = 'some other failure'
elif case == 'fail_device_less_pass':
    report['viewports'].append({'viewport': 'phone-landscape', 'result': 0, 'verdict': 'pass', 'failures': [], 'unchecked': []})
elif case == 'unrecorded':
    report['failures'].append('check/host problem: could not record play check')
    code = 75
with open(path, 'w') as handle:
    json.dump(report, handle)
sys.exit(code)
PYGM
GM
chmod +x "$scratch/gm"
export OGM_QA_GM=$scratch/gm OGM_TEST_CALLS=$scratch/calls OGM_ENV_DIR=$scratch/env OGM_TEST_SCRATCH=$scratch
mkdir -p "$scratch/env"
printf 'OGM_PUBLIC_APP_ORIGIN=https://app.example\nOGM_APP_ALIAS_ORIGINS="https://bare.example https://old.example"\n' \
  > "$scratch/env/web.env"
printf 'OGM_GAMES_ORIGIN=https://games.example/\n' > "$scratch/env/api.env"
attention=$scratch/attention

set +e
"$check" --db "$db" --repo "$stack" --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a game stuck on Try again fails'
assert_eq "qa play-check g_bad build_bad --out $stack/assets-local/review/app/play-check/build_bad
qa play-check g_bad build_bad --out $stack/assets-local/review/app/play-check/build_bad
qa play-check g_fam build_fam --out $stack/assets-local/review/app/play-check/build_fam
qa play-check g_ok build_new --out $stack/assets-local/review/app/play-check/build_new" "$(cat "$scratch/calls")" \
  'each live game is played, a failing one twice; private games are included and candidate and QA builds are skipped'
assert_grep 'ok build_new: ok' "$scratch/out"
assert_grep 'fam build_fam: ok' "$scratch/out"
assert_grep 'new: no tested build, not played' "$scratch/out"
# A type the game sent with a newline in it is shown as ?, so it cannot forge an attention line.
line="bad build_bad: phone-landscape: bridge error; phone-landscape: the shell shows Try again; trace phone-landscape: hello>load.progress x65>[?]; host load [0-9]+; stills $stack/assets-local/review/app/play-check/build_bad"
grep -qE "$line" "$scratch/out" || fail "missing failure line: $line"
assert_grep 'exit=1 qa-game-play' "$scratch/out"
assert_eq 1 "$(wc -l < "$attention")" 'one attention line for the one failing game'
grep -qE "qa-game-play failed: $line" "$attention" || fail 'attention line lacks the failure, trace, load and stills'

# The publish hook plays only the game it published.
: > "$scratch/calls"
"$check" --db "$db" --repo "$stack" --game ok > "$scratch/out"
assert_eq "qa play-check g_ok build_new --out $stack/assets-local/review/app/play-check/build_new" "$(cat "$scratch/calls")" \
  '--game plays one game'
assert_grep 'exit=0 qa-game-play' "$scratch/out"

# A game that fails one play and passes the next (a loaded host) is ok, and wakes no one.
: > "$scratch/calls"
: > "$attention"
OGM_TEST_FLAKY=g_ok "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
assert_grep 'ok build_new: first play failed (phone: could not tap "Play"), playing again' "$scratch/out"
assert_grep 'ok build_new: ok' "$scratch/out"
assert_grep 'exit=0 qa-game-play' "$scratch/out"
[[ ! -s $attention ]] || fail 'a game that passed its second play woke the Executor'

# The publish hook plays the build it just published, even when it is not the latest tested one.
: > "$scratch/calls"
"$check" --db "$db" --repo "$stack" --game ok --build build_old > "$scratch/out"
assert_eq "qa play-check g_ok build_old --out $stack/assets-local/review/app/play-check/build_old" "$(cat "$scratch/calls")" \
  '--build plays that build'
set +e
"$check" --db "$db" --repo "$stack" --game ok --build build_bad > /dev/null 2>&1
rc=$?
set -e
assert_eq 64 "$rc" "another game's build is refused"
set +e
"$check" --db "$db" --repo "$stack" --game ok --build '' > /dev/null 2>&1
rc=$?
set -e
assert_eq 64 "$rc" 'an empty build id is refused, never replaced by the latest build'

# The release pointer is authoritative when the artifact release gate is enabled.
cp "$scratch/env/api.env" "$scratch/original-api.env"
printf "OGM_ARTIFACT_RELEASE_GATE=false\n  OGM_ARTIFACT_RELEASE_GATE = 'true'  \n" >> "$scratch/env/api.env"
: > "$scratch/calls"
"$check" --db "$db" --repo "$stack" --game ok > "$scratch/out"
assert_eq "qa play-check g_ok build_old --out $stack/assets-local/review/app/play-check/build_old" "$(cat "$scratch/calls")" \
  'the release sweep does not play the editor head or candidate'
mv "$scratch/original-api.env" "$scratch/env/api.env"

# A release verdict belongs to only that build and ignores unrelated global smoke checks.
: > "$scratch/calls"
: > "$scratch/calls.frames"
: > "$scratch/calls.cards"
OGM_TEST_FRAME_FAIL=1 OGM_TEST_CARDS_FAIL=1 "$check" --db "$db" --repo "$stack" --release-check --release-rev 17 --game ok --build build_candidate > "$scratch/out"
assert_eq 1 "$(wc -l < "$scratch/calls")" 'only the candidate was checked'
grep -qE '^qa play-check g_ok build_candidate .* --release-check --release-rev 17$' "$scratch/calls" || fail 'the exact candidate revision was not passed to scoped play'
assert_grep 'ok build_candidate: ok' "$scratch/out"
[[ ! -s $scratch/calls.frames && ! -s $scratch/calls.cards ]] || fail 'candidate checks ran the live frame or card sweep'

for test_case in missing_release_proof wrong_release_revision; do
  set +e
  OGM_TEST_REPORT_CASE=$test_case "$check" --db "$db" --repo "$stack" --release-check --release-rev 17 --game ok --build build_candidate > "$scratch/out"
  rc=$?
  set -e
  assert_eq 75 "$rc" "a candidate report with $test_case is inconclusive"
  assert_grep 'without a valid game verdict' "$scratch/out"
done

# Periodic release retries retain the evidence linked from the one host alert and discard unlinked attempts.
release_attention=$scratch/release-attention
release_evidence=$stack/assets-local/review/app/play-check/build_candidate
for iteration in 1 2 3; do
  rc=0
  OGM_QA_ROOT="$scratch/retention-state" OGM_TEST_HOST=g_ok \
    "$check" --db "$db" --repo "$stack" --release-check --release-rev 17 --game ok --build build_candidate \
    --attention "$release_attention" > "$scratch/out" || rc=$?
  assert_eq 75 "$rc" "release retry $iteration remains inconclusive"
done
assert_eq 1 "$(wc -l < "$release_attention")" 'only one host alert is written'
linked=$(sed -n 's/^.*; stills //p' "$release_attention")
[[ -f $linked/play-check.json ]] || fail 'the host alert must point to retained evidence'
assert_eq 2 "$(find "$release_evidence" -maxdepth 1 -type d -name 'release-*' | wc -l)" \
  'only passing evidence and the evidence linked from the host alert are retained'

: > "$scratch/calls"
rc=0
OGM_TEST_FAIL_THEN_SILENT=g_ok "$check" --db "$db" --repo "$stack" \
  --release-check --release-rev 17 --game ok --build build_candidate > "$scratch/out" || rc=$?
assert_eq 75 "$rc" 'a retry that wrote no report cannot reuse the first failure'
assert_eq 2 "$(wc -l < "$scratch/calls")" 'the initial failure was retried'
assert_grep 'without a valid report' "$scratch/out"
assert_eq 2 "$(find "$release_evidence" -maxdepth 1 -type d -name 'release-*' | wc -l)" \
  'a silent retry does not leave unlinked evidence'

rc=0
OGM_TEST_REPORT_CASE=flaky "$check" --db "$db" --repo "$stack" --release-check --release-rev 17 --game ok \
  --build build_candidate --attention "$release_attention" > "$scratch/out" || rc=$?
assert_eq 1 "$rc" 'a repeated candidate failure stays a failure'
linked=$(tail -n 1 "$release_attention" | sed -n 's/^.*; stills //p')
[[ -f $linked/play-check.json ]] || fail 'the confirmed failure must point to retained evidence'

# QA fixtures are available for an explicit rehearsal and still absent from the ordinary sweep.
"$check" --db "$db" --repo "$stack" --release-check --release-rev 0 --game qa-review --build build_qa > "$scratch/out"
assert_grep 'qa-review build_qa: ok' "$scratch/out"
"$check" --db "$db" --repo "$stack" --release-check --release-rev 0 --game g_noslug --build build_noslug > "$scratch/out"
assert_grep 'g_noslug build_noslug: ok' "$scratch/out"

# Without a valid report the host has not proven a game failure, even when the process returns success.
for test_case in silent timeout success invalid wrong_shape empty_report empty_failure; do
  : > "$attention"
  set +e
  case $test_case in
    silent) OGM_TEST_SILENT=g_ok "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out" ;;
    timeout) OGM_TEST_SILENT=g_ok OGM_TEST_SILENT_EXIT=124 "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out" ;;
    success) OGM_TEST_SILENT=g_ok OGM_TEST_SILENT_EXIT=0 "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out" ;;
    invalid) OGM_TEST_BROKEN_REPORT=g_ok "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out" ;;
    wrong_shape) OGM_TEST_BROKEN_REPORT=g_ok OGM_TEST_REPORT_BODY='[]' "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out" ;;
    empty_report) OGM_TEST_BROKEN_REPORT=g_ok OGM_TEST_REPORT_BODY='{}' "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out" ;;
    empty_failure) OGM_TEST_BROKEN_REPORT=g_ok OGM_TEST_REPORT_BODY='{"failures":[]}' "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out" ;;
  esac
  rc=$?
  set -e
  assert_eq 75 "$rc" "$test_case: an unproved result is a host problem"
  assert_grep 'not a game failure' "$scratch/out"
  if grep -q 'qa-game-play failed:' "$attention"; then fail "$test_case was reported as a game failure"; fi
done

# A pass the API could not record still needs per-build inconclusive tracking and attention after repetition.
: > "$attention"
for iteration in 1 2 3; do
  set +e
  OGM_QA_ROOT="$scratch/unrecorded-state" OGM_TEST_REPORT_CASE=unrecorded \
    "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
  rc=$?
  set -e
  assert_eq 75 "$rc" 'an unrecorded pass is a host problem'
  assert_grep 'inconclusive-host' "$scratch/out"
  if grep -q 'qa-game-play failed:' "$attention"; then fail 'an unrecorded pass was reported as a game failure'; fi
  if [[ $iteration == 1 ]]; then
    assert_eq 0 "$(wc -l < "$attention")" 'one unrecorded pass raises no attention'
  else
    assert_eq 1 "$(wc -l < "$attention")" 'repeated unrecorded passes raise exactly one attention'
    assert_grep 'qa-game-play inconclusive-host ok build_new: 2 plays the host could not run' "$attention"
  fi
done

# A host exit with a missing or contradictory verdict must enter the same per-build attention path.
for test_case in missing_verdict contradictory_verdict; do
  : > "$attention"
  if [[ $test_case == missing_verdict ]]; then
    report_body='{"failures":["scoped build access unavailable"]}'
  else
    report_body='{"verdict":"fail","failures":["host capture unavailable"]}'
  fi
  for iteration in 1 2 3; do
    set +e
    OGM_QA_ROOT="$scratch/host-$test_case" OGM_QA_LOAD_MAX=0 OGM_QA_LOAD_WAIT_SEC=0 \
      OGM_TEST_BROKEN_REPORT=g_ok OGM_TEST_REPORT_EXIT=75 OGM_TEST_REPORT_BODY=$report_body \
      "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
    rc=$?
    set -e
    assert_eq 75 "$rc" "$test_case: a host exit is never a game failure"
    assert_grep 'inconclusive-host' "$scratch/out"
    if grep -q 'qa-game-play failed:' "$attention"; then fail "$test_case was reported as a game failure"; fi
    if [[ $iteration == 1 ]]; then
      assert_eq 0 "$(wc -l < "$attention")" "$test_case: one host outcome raises no attention"
    else
      assert_eq 1 "$(wc -l < "$attention")" "$test_case: repeated host outcomes raise exactly one attention"
      assert_grep 'qa-game-play inconclusive-host ok build_new: 2 plays the host could not run' "$attention"
    fi
  done
done

# playRecord uses JavaScript UTF-16 slicing; its 299th code unit can be half of an emoji.
: > "$attention"
set +e
OGM_TEST_REPORT_CASE=utf16_split "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a game failure remains valid when the recorded reason cuts through an emoji'
assert_grep 'qa-game-play failed:' "$attention"

: > "$attention"
set +e
OGM_QA_ROOT="$scratch/utf16-inconsistent" OGM_TEST_REPORT_CASE=utf16_inconsistent OGM_TEST_CARDS_ERROR=1 \
  "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 75 "$rc" 'an inconsistent truncated reason is inconclusive'
assert_grep 'qa-cards-check incomplete:' "$attention"
if grep -q 'qa-game-play failed:' "$attention"; then fail 'an inconsistent reason was reported as a game failure'; fi

# The real aggregate can report failure without running a viewport, even for a missing or expired QA session.
# Reject missing, mismatched, and contradictory evidence for both game and pass verdicts.
for test_case in missing_session expired_session missing_setup scoped_refused wrong_game wrong_build wrong_nested_game \
  wrong_nested_build missing_verdict invalid_verdict missing_checks empty_checks invalid_check check_verdict_mismatch \
  missing_game_evidence invalid_unchecked invalid_observation invalid_viewport_trace wrong_viewport_build \
  success_without_evidence partial_pass_phone partial_pass_landscape fail_exit_success pass_exit_failure \
  pass_with_failure fail_without_failure missing_viewports empty_viewports pass_viewport_result_failure \
  pass_viewport_failure_only pass_missing_viewport pass_swapped_dimensions pass_duplicate_viewport fail_missing_viewport \
  fail_viewport_result_pass fail_viewport_failure_missing fail_viewport_failure_mismatch fail_viewport_evidence_mismatch \
  fail_device_less_pass; do
  : > "$attention"
  set +e
  OGM_QA_ROOT="$scratch/report-$test_case" OGM_QA_LOAD_MAX=0 OGM_QA_LOAD_WAIT_SEC=0 \
    OGM_TEST_REPORT_CASE=$test_case "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
  rc=$?
  set -e
  assert_eq 75 "$rc" "$test_case: absent or contradictory viewport evidence is a host problem"
  assert_grep 'not a game failure' "$scratch/out"
  if grep -q 'qa-game-play failed:' "$attention"; then fail "$test_case was reported as a game failure"; fi
done

: > "$attention"
set +e
OGM_TEST_REPORT_CASE=game_and_host OGM_TEST_CARDS_ERROR=1 "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a real viewport failure still takes precedence over another viewport being inconclusive'
assert_grep 'qa-game-play failed:' "$attention"
assert_grep 'qa-cards-check incomplete:' "$attention"

# Scoped access down after the play check's own retries is inconclusive; a loaded host is played again later.
: > "$scratch/calls"
: > "$attention"
set +e
OGM_QA_ROOT="$scratch/scoped-host-state" OGM_QA_LOAD_MAX=0 OGM_QA_LOAD_WAIT_SEC=0 OGM_TEST_HOST=g_ok \
  "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 75 "$rc" 'a host problem exits 75'
assert_eq 1 "$(wc -l < "$scratch/calls")" 'a loaded host is not played twice at once'
assert_grep 'ok build_new: inconclusive-host: phone: qa play-check: check/host problem: scoped build access unavailable after 4 tries; not a game failure' "$scratch/out"
assert_grep 'exit=75 qa-game-play' "$scratch/out"
[[ ! -s $attention ]] || fail 'a host problem woke the Executor as a game failure'

# A play the host could not run (#2150) is played again when the load allows, never counts as a pass or a failure,
# and repeated inconclusive plays of one build raise exactly one attention line for it.
export OGM_QA_ROOT=$scratch/qa-state
: > "$scratch/calls"
: > "$attention"
set +e
OGM_TEST_STARVED=g_ok OGM_QA_LOAD_MAX=1000 "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 75 "$rc" 'an inconclusive play is a host problem, not a pass or a game failure'
assert_eq 2 "$(wc -l < "$scratch/calls")" 'an inconclusive play is played again when the load allows'
assert_grep 'ok build_new: inconclusive-host (phone: inconclusive: renderer starved (software compositing)), playing again' "$scratch/out"
assert_grep 'ok build_new: inconclusive-host: phone: inconclusive: renderer starved' "$scratch/out"
assert_eq 1 "$(wc -l < "$attention")" 'two inconclusive plays of one build raise one attention line'
assert_grep 'qa-game-play inconclusive-host ok build_new: 2 plays the host could not run, not a game failure' "$attention"
if grep -q 'qa-game-play failed' "$attention"; then fail 'an inconclusive play was reported as a game failure'; fi
: > "$scratch/calls"
set +e
OGM_TEST_STARVED=g_ok OGM_QA_LOAD_MAX=0 OGM_QA_LOAD_WAIT_SEC=0 "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 75 "$rc" 'a later inconclusive play is still a host problem'
assert_eq 1 "$(wc -l < "$scratch/calls")" 'a loaded host is not played again at once'
assert_grep 'ok build_new: inconclusive-host and the host load stayed high; not played again now' "$scratch/out"
assert_eq 1 "$(wc -l < "$attention")" 'more inconclusive plays of the same build add no attention line'
export OGM_QA_ROOT=$scratch/qa-default
: > "$attention"

# A confirmed first failure followed by an inconclusive retry must be counted, so repeated runs cannot go unnoticed.
for iteration in 1 2 3; do
  : > "$scratch/calls"
  set +e
  OGM_QA_ROOT="$scratch/retry-state" OGM_QA_LOAD_MAX=0 OGM_QA_LOAD_WAIT_SEC=0 OGM_TEST_FAIL_THEN_HOST=g_ok \
    "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
  rc=$?
  set -e
  assert_eq 75 "$rc" 'a failure followed by an inconclusive retry is a host problem'
  assert_eq 2 "$(wc -l < "$scratch/calls")" 'the failed play is retried once'
  assert_grep 'inconclusive-host:' "$scratch/out"
  if grep -q 'qa-game-play failed:' "$attention"; then fail 'an inconclusive retry was reported as a game failure'; fi
  if [[ $iteration == 1 ]]; then
    assert_eq 0 "$(wc -l < "$attention")" 'one inconclusive retry raises no attention'
  else
    assert_eq 1 "$(wc -l < "$attention")" 'two or more inconclusive retries raise exactly one attention'
    assert_grep 'qa-game-play inconclusive-host ok build_new: 2 plays the host could not run, not a game failure' "$attention"
  fi
done
: > "$attention"

# A check that starts while the stack restarts waits for the API's /healthz (#1777): it plays once /healthz answers,
# and a /healthz that never answers is a host problem that plays nothing.
mkdir -p "$scratch/www"
port=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
cp "$scratch/env/api.env" "$scratch/api.env.saved"
printf 'OGM_API_PORT=%s\n' "$port" >> "$scratch/env/api.env"
: > "$scratch/calls"
set +e
OGM_QA_HEALTH_WAIT_SEC=0 "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 75 "$rc" 'an API that never answers /healthz is a host problem'
assert_grep 'api: /healthz did not answer within 0 s: check/host problem, not a game failure' "$scratch/out"
[[ ! -s $scratch/calls ]] || fail 'a game was played while the API was down'
[[ ! -s $attention ]] || fail 'a down API woke the Executor as a game failure'
touch "$scratch/www/healthz"
(sleep 2 && exec python3 -m http.server --bind 127.0.0.1 --directory "$scratch/www" "$port") > /dev/null 2>&1 &
server=$!
OGM_QA_HEALTH_WAIT_SEC=60 "$check" --db "$db" --repo "$stack" --game ok > "$scratch/out"
kill "$server" 2> /dev/null || :
assert_grep 'ok build_new: ok' "$scratch/out"
assert_grep 'exit=0 qa-game-play' "$scratch/out"
mv "$scratch/api.env.saved" "$scratch/env/api.env"

# The frame check's scoped access backs off 2 s, 5 s, 15 s like `gm qa play-check`, then reports a host problem; a
# refusal (bad token) fails at once and is no host problem.
python3 - "$check" << 'PY2' || fail 'scoped access does not retry with backoff before a host problem'
import importlib.machinery, importlib.util, sys
loader = importlib.machinery.SourceFileLoader('qa_game_play', sys.argv[1])
module = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
loader.exec_module(module)
waits, calls = [], []
module.time.sleep = waits.append
def refused(*args, **kwargs):
    calls.append(1)
    raise OSError('connection refused')
module.urllib.request.urlopen = refused
try:
    module.scoped_url({'OGM_API_PORT': '1', 'OGM_INTERNAL_TOKEN': 't'}, 'https://games.example', 'g', 'b')
    sys.exit('no error')
except module.HostProblem as error:
    assert 'check/host problem' in str(error), error
assert waits == [2, 5, 15] and len(calls) == 4, (waits, calls)
waits.clear()
def unauthorized(*args, **kwargs):
    raise module.urllib.error.HTTPError('http://x', 401, 'Unauthorized', {}, None)
module.urllib.request.urlopen = unauthorized
try:
    module.scoped_url({'OGM_API_PORT': '1', 'OGM_INTERNAL_TOKEN': 't'}, 'https://games.example', 'g', 'b')
    sys.exit('no error')
except module.HostProblem:
    sys.exit('a refusal was called a host problem')
except RuntimeError as error:
    assert 'refused: HTTP 401' in str(error), error
assert waits == [], waits
PY2

# Bad usage.
set +e
"$check" --db "$db" --game > /dev/null 2>&1
rc=$?
set -e
assert_eq 64 "$rc" 'a flag without its value is bad usage'

# The check itself crashing is not "a game failed": exit 70, and no attention line pretends otherwise.
: > "$attention"
set +e
"$check" --db "$scratch/not-a-db" --repo "$stack" --attention "$attention" > /dev/null 2>&1
rc=$?
printf 'not sqlite' > "$scratch/broken.sqlite3"
"$check" --db "$scratch/broken.sqlite3" --repo "$stack" --attention "$attention" > "$scratch/out" 2>&1
crash=$?
set -e
assert_eq 64 "$rc" 'a missing database is bad usage'
assert_eq 70 "$crash" 'a crash exits 70'
assert_grep 'exit=70 qa-game-play' "$scratch/out"
[[ ! -s $attention ]] || fail 'a crash wrote an attention line'

# Every app domain frames the first game's build in WebKit before any play (#1297); a refused frame fails and wakes
# the Executor, and --frames-only (web deploys) plays nothing.
: > "$scratch/calls"
: > "$scratch/calls.frames"
"$check" --db "$db" --repo "$stack" --game ok > "$scratch/out"
frame='qa frame-check https://games.example/g/g_ok/build_new/ --app https://app.example --app https://bare.example --app https://old.example'
assert_eq "$frame" "$(cat "$scratch/calls.frames")" 'the app origin first, then each alias, frame the played build'
assert_eq "qa play-check g_ok build_new --out $stack/assets-local/review/app/play-check/build_new" "$(cat "$scratch/calls")" \
  'the game still plays after its frame check'
assert_grep 'frames ok build_new: ok on https://app.example https://bare.example https://old.example' "$scratch/out"

: > "$scratch/calls"
: > "$scratch/calls.frames"
: > "$attention"
set +e
OGM_TEST_FRAME_FAIL=1 "$check" --db "$db" --repo "$stack" --frames-only --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a refused frame fails'
assert_eq "${frame/g_ok\/build_new/g_bad/build_bad}" "$(sed -n 1p "$scratch/calls.frames")" \
  'without --game the first game with a tested build is framed'
assert_eq 2 "$(wc -l < "$scratch/calls.frames")" 'a failing frame check runs once more'
[[ ! -s $scratch/calls ]] || fail '--frames-only played a game'
assert_grep 'qa-frame-check failed: frames bad build_bad: fail https://bare.example: refused: frame-ancestors' "$attention"

# A missing browser or capture slot is not a game failure, including when only one attempt reported a failure.
for test_case in host mixed error timeout; do
  : > "$scratch/calls.frames"
  : > "$attention"
  set +e
  if [[ $test_case == host ]]; then
    OGM_TEST_FRAME_HOST=1 "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
  elif [[ $test_case == mixed ]]; then
    OGM_TEST_FRAME_MIXED=1 "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
  elif [[ $test_case == error ]]; then
    OGM_TEST_FRAME_ERROR=1 "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
  else
    OGM_TEST_FRAME_TIMEOUT=1 "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
  fi
  rc=$?
  set -e
  assert_eq 75 "$rc" "$test_case: an incomplete frame check is a host problem"
  if grep -q 'qa-frame-check failed:' "$attention"; then fail "$test_case: frame host failure reported as a game failure"; fi
done

# A navigation timeout does not hide a separately observed refusal or bad redirect.
for test_case in refusal redirect; do
  : > "$scratch/calls.frames"
  : > "$attention"
  set +e
  if [[ $test_case == refusal ]]; then
    OGM_TEST_FRAME_TIMEOUT_WITH_REFUSAL=1 OGM_TEST_CARDS_ERROR=1 "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
  else
    OGM_TEST_FRAME_TIMEOUT_WITH_REDIRECT=1 OGM_TEST_CARDS_ERROR=1 "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
  fi
  rc=$?
  set -e
  assert_eq 1 "$rc" "$test_case: concrete frame failures remain failures alongside a timeout"
  assert_grep 'qa-frame-check failed:' "$attention"
  assert_grep 'qa-cards-check incomplete:' "$attention"
done

# Every game card's thumbnail and logo must show and stay on the app origin's list (#1312), on web deploys too; a
# card that blanks fails and wakes the Executor after one more check.
: > "$scratch/calls.cards"
: > "$scratch/calls.resume"
"$check" --db "$db" --repo "$stack" --game ok > "$scratch/out"
cards="qa cards-check --app https://app.example --out $stack/assets-local/review/app/cards-check"
assert_eq "$cards" "$(cat "$scratch/calls.cards")" 'the cards are checked once on the app origin'
assert_grep 'cards: ok' "$scratch/out"
[[ ! -s $scratch/calls.resume ]] || fail 'a targeted publish must not run the long resume check'
: > "$attention"
set +e
OGM_TEST_RESUME_FAIL=1 "$check" --db "$db" --repo "$stack" --frames-only --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a slow resume fails'
assert_grep "qa resume-check --app https://app.example --out $stack/assets-local/review/app/resume-check" "$scratch/calls.resume"
assert_grep 'qa-resume-check failed: resume: fail: phone: selected game did not return within 1 s after 30 s' "$attention"
: > "$attention"
set +e
OGM_TEST_RESUME_MIXED=1 OGM_TEST_CARDS_ERROR=1 "$check" --db "$db" --repo "$stack" --frames-only --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a confirmed resume failure is preserved alongside a later check error'
assert_grep 'qa-resume-check failed:' "$attention"
assert_grep 'phone: selected game did not return within 1 s after 30 s' "$attention"
assert_grep 'qa-cards-check incomplete:' "$attention"
: > "$attention"
set +e
OGM_TEST_RESUME_REPORT_ERROR=1 "$check" --db "$db" --repo "$stack" --frames-only --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 75 "$rc" 'a resume report-write failure is a host problem'
assert_grep 'qa-resume-check incomplete:' "$attention"
if grep -q 'qa-resume-check failed:' "$attention"; then fail 'a report-write error was reported as a product failure'; fi
: > "$attention"
set +e
OGM_TEST_RESUME_HOST=1 "$check" --db "$db" --repo "$stack" --frames-only --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 75 "$rc" 'a starved frame control is a host problem'
assert_grep 'inconclusive: host frame starvation (control 19 fps)' "$scratch/out"
assert_grep 'qa-resume-check incomplete: check/host problem' "$attention"
if grep -q 'qa-resume-check failed:' "$attention"; then fail 'host starvation was reported as a product failure'; fi
: > "$attention"
set +e
OGM_TEST_RESUME_TIMEOUT=1 "$check" --db "$db" --repo "$stack" --frames-only --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 75 "$rc" 'a resume process timeout is a host problem'
if grep -q 'qa-resume-check failed:' "$attention"; then fail 'resume timeout was reported as a product failure'; fi
: > "$attention"
set +e
OGM_TEST_RESUME_ERROR=1 "$check" --db "$db" --repo "$stack" --frames-only --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 75 "$rc" 'a missing QA session is a host problem'
if grep -q 'qa-resume-check failed:' "$attention"; then fail 'missing QA session was reported as a product failure'; fi
: > "$attention"
set +e
OGM_TEST_RESUME_HOST=1 OGM_TEST_CARDS_FAIL=1 "$check" --db "$db" --repo "$stack" --frames-only --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a real card failure takes precedence over resume host starvation'
assert_grep 'qa-resume-check incomplete: check/host problem' "$attention"
assert_grep 'qa-cards-check failed:' "$attention"
: > "$scratch/calls.cards"
: > "$attention"
set +e
OGM_TEST_CARDS_FAIL=1 "$check" --db "$db" --repo "$stack" --frames-only --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a card whose logo vanishes fails'
assert_eq 2 "$(wc -l < "$scratch/calls.cards")" 'a failing cards check runs once more'
assert_grep "qa-cards-check failed: cards: fail: Dusk Helm logo: disappeared 1.2 s after it showed (loading); report $stack/assets-local/review/app/cards-check" "$attention"

for test_case in host mixed error; do
  : > "$scratch/calls.cards"
  : > "$attention"
  set +e
  if [[ $test_case == host ]]; then
    OGM_TEST_CARDS_HOST=1 "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
  elif [[ $test_case == mixed ]]; then
    OGM_TEST_CARDS_MIXED=1 "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
  else
    OGM_TEST_CARDS_ERROR=1 "$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
  fi
  rc=$?
  set -e
  assert_eq 75 "$rc" "$test_case: an incomplete cards check is a host problem"
  if grep -q 'qa-cards-check failed:' "$attention"; then fail "$test_case: cards host failure reported as a game failure"; fi
done

# A host missing the app or games origin cannot check the game, and must never pass or blame the game.
mv "$scratch/env/api.env" "$scratch/api.env"
: > "$attention"
set +e
"$check" --db "$db" --repo "$stack" --game ok --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 75 "$rc" 'an unconfigured frame check is a host problem'
assert_grep 'qa-frame-check incomplete: frames: not checked: OGM_PUBLIC_APP_ORIGIN in web.env or OGM_GAMES_ORIGIN' "$attention"
mv "$scratch/api.env" "$scratch/env/api.env"

python3 - "$db" << 'PY'
import sqlite3, sys
with sqlite3.connect(sys.argv[1]) as db:
    db.execute("update games set release_state = 'coming_soon' where slug = 'ok'")
PY
"$check" --db "$db" --repo "$stack" --game ok > "$scratch/out"
assert_grep 'ok: not checked (coming soon)' "$scratch/out"
assert_grep 'exit=0 qa-game-play' "$scratch/out"

echo 'qa-game-play: ok'
