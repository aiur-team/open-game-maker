#!/usr/bin/env bash
# ogm-qa launch (#1423) against fake pnpm, gm, gh and prod checks. The go/no-go must be GO only when every row passed:
# a skipped Blobs system test (no Blobs dist) or a missing QA session must read NO-GO, never green. App and game checks
# stay in separate tables, every prod check that writes names its write, and the system suite runs in a temporary
# folder that is gone afterwards.

set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export OGM_TEST_CALLS=$scratch/calls OGM_QA_ROOT=$scratch/state
unset OGM_QA_ATTENTION

# The fake pnpm writes a Playwright JSON report for each run: every auth-system test at both sizes, the New Game
# journey, one menu test that skips itself in the phone project (as game-menu.spec.ts does on purpose). OGM_TEST_SKIP_BLOBS
# skips the landscape hosted Blobs tests: one size passing is not a pass. OGM_TEST_NEW_FAIL adds a failing auth-system
# test that no row names.
cat > "$scratch/pnpm" << 'PNPM'
#!/usr/bin/env bash
printf 'pnpm %s tmp=%s\n' "$*" "$TMPDIR" >> "$OGM_TEST_CALLS"
[[ " $* " == *" playwright "* ]] || exit "${OGM_TEST_RC_BUILD:-0}"
trap 'exit "${OGM_TEST_RC_PLAYWRIGHT:-0}"' EXIT
node - "$*" << 'NODE'
const args = process.argv[2];
const auth = [...(process.env.OGM_TEST_NEW_FAIL ? ['a test added later'] : []), 'email sign-in enforces permissions', 'room invites admit a separate signed-in player',
  'build chat stores the message', 'dictation reaches the chat composer', 'review records a verdict and note',
  'resource limits are visible and refuse a consuming job', 'player files a bug from a hosted game',
  'hosted Blobs starts a CPU match', 'hosted Blobs starts an online match with two players',
  'manual edit persists through the real game host'];
const skip = (size, title) => process.env.OGM_TEST_SKIP_BLOBS && size === '844x390' && title.startsWith('hosted Blobs');
const status = (size, title) => (title === 'a test added later' ? 'unexpected' : skip(size, title) ? 'skipped' : 'expected');
const spec = (title, size) => ({ title, tests: [{ status: status(size, title) }] });
let suites;
if (args.includes('auth-system')) {
  suites = [{ title: 'auth-system.spec.ts', specs: [], suites: ['390x844', '844x390'].map((size) => ({ title: size, specs: auth.map((title) => spec(title, size)) })) }];
} else if (args.includes('system.playwright')) {
  suites = [{ title: 'local-stack.case.ts', specs: ['390x844', '844x390'].map((s) => spec(`real local API and web admit New Game at ${s}`)) }];
} else {
  suites = [{ title: 'game-menu.spec.ts', specs: [{ title: 'pause menu opens', tests: [{ status: 'expected' }, { status: 'skipped' }] }] }];
}
require('node:fs').writeFileSync(process.env.PLAYWRIGHT_JSON_OUTPUT_NAME, JSON.stringify({ suites }));
NODE
PNPM
mkdir -p "$scratch/bin"
for check in ogm-qa-session ogm-qa-signin qa-energy-budget ogm-qa-paid-apis ogm-qa-test-games ogm-qa-game-boot ogm-qa-game-play ogm-qa-game-health ogm-qa-coming-soon; do
  cat > "$scratch/bin/$check" << CHECK
#!/usr/bin/env bash
echo "$check \$*" >> "\$OGM_TEST_CALLS"
[[ $check == ogm-qa-game-play ]] && echo 'blobs build_7: ok' && echo 'dusk-helm: not checked (coming soon)'
rc=0
[[ $check == ogm-qa-session ]] && rc=\${OGM_TEST_RC_SESSION:-0}
[[ $check == ogm-qa-game-health ]] && rc=\${OGM_TEST_RC_HEALTH:-0}
echo "exit=\$rc $check"
exit \$rc
CHECK
done
printf '#!/usr/bin/env bash\necho "gm $*" >> "$OGM_TEST_CALLS"\n[[ ${OGM_QA_BROWSER_CACHE:-} == 1 ]]\n' > "$scratch/gm"
printf '#!/usr/bin/env bash\necho "gh $*" >> "$OGM_TEST_CALLS"\ncp "$5" "$OGM_TEST_POSTED"\n' > "$scratch/gh"
chmod +x "$scratch/pnpm" "$scratch/gm" "$scratch/gh" "$scratch/bin/"*
export OGM_QA_PNPM=$scratch/pnpm OGM_QA_GM=$scratch/gm OGM_QA_GH=$scratch/gh OGM_QA_LAUNCH_BIN=$scratch/bin
export OGM_TEST_POSTED=$scratch/posted.md
export TMPDIR=$scratch/tmp
mkdir -p "$TMPDIR"

# All green: GO, exit 0, through `ogm-qa launch`, posted to the issue.
: > "$OGM_TEST_CALLS"
"$repo/ops/bin/ogm-qa" launch --out "$scratch/go" --post 1423 --attention "$scratch/go-attention" > "$scratch/go.out" ||
  fail "an all-green run must exit 0"
[[ ! -e $scratch/go-attention ]] || fail "a GO run must not wake the Executor"
report=$scratch/go/launch.md
assert_grep '# ogm-qa launch: GO' "$report"
assert_not_grep '| fail |' "$report"
assert_not_grep '| skip |' "$report"
# App and game checks are separate tables: the Blobs and every-game rows sit under Game checks only.
app=$(sed -n '/^## App checks/,/^## Game checks/p' "$report")
game=$(sed -n '/^## Game checks/,/^## Prod writes/p' "$report")
grep -Fq '| S9 | sign-in | email sign-in and permissions | local (temp) | pass |' <<< "$app" || fail "the system sign-in row is missing"
grep -Fq '| S5 | play and edit menus | menu specs (fixtures), desktop and phone | local (temp) | pass | 1 passed' <<< "$app" ||
  fail "a test that skips itself in one project and passes in another must pass"
grep -Fq '| S1 | New Game | New Game admission, both sizes | local (temp) | pass | 2 passed' <<< "$app" || fail "New Game row"
grep -Fq '| S2 | New Game, edit chat | dictation and two-way voice | tailnet preview | pass |' <<< "$app" || fail "the voice QA row must name the preview"
grep -Fq '| S4 | ticket chat |' <<< "$app" || fail "the ticket chat prod row is missing"
grep -Fq 'blobs' <<< "$app" && fail "a Blobs row leaked into the app table"
grep -Fq '| S7 | blobs | hosted CPU match | local (temp) | pass | 2 passed' <<< "$game" || fail "Blobs CPU row"
grep -Fq 'blobs build_7: ok' <<< "$game" || fail "the game-play row must record which build each game played"
grep -Fq 'real mobile role matrix through pause' <<< "$game" || fail "the real game-health matrix row is missing"
grep -Fq '| S8 | dusk-helm |' <<< "$game" || fail "Coming Soon row"
# Every prod check that writes names its write; read-only ones are not listed.
assert_grep '- QA session: signs the dedicated QA creator in (on a new host' "$report"
assert_grep '- consuming job refused at the limit: sets a weekly limit on the fenced QA account' "$report"
assert_grep '- text, image and verdict to a running ticket: sends one text' "$report"
assert_grep '- plays in the prod shell (Blobs Endless and CPU journeys): opens each published game as the QA account' "$report"
assert_not_grep '- entry files served:' "$report"
# The system suite runs in a temporary folder, removed afterwards; the hosted Blobs tests get the dist.
tmp=$(grep -o 'tmp=[^ ]*' "$OGM_TEST_CALLS" | head -n 1 | cut -d= -f2)
[[ $tmp == "$TMPDIR"/ogm-qa-launch.* ]] || fail "the system suite must run in its own temp folder, got $tmp"
[[ ! -e $tmp ]] || fail "the system temp folder must be removed"
assert_grep 'pnpm exec playwright test e2e/auth-system.spec.ts --project=desktop --reporter=json' "$OGM_TEST_CALLS"
assert_grep "gm qa voice-e2e --out $scratch/go/voice-e2e" "$OGM_TEST_CALLS"
assert_not_grep 'gm qa voice-e2e --sha' "$OGM_TEST_CALLS"
assert_grep 'gm qa catalogue-check' "$OGM_TEST_CALLS"
assert_grep 'pnpm --filter @ogm/gm-cli build' "$OGM_TEST_CALLS"
assert_grep 'gh issue comment 1423 --body-file' "$OGM_TEST_CALLS"
cmp -s "$report" "$OGM_TEST_POSTED" || fail "the posted comment must be the table"

# A skipped landscape Blobs test is NO-GO even though portrait passed.
rc=0
OGM_TEST_RC_HEALTH=3 "$repo/ops/bin/ogm-qa-launch" --out "$scratch/no-access" > /dev/null || rc=$?
assert_eq 1 "$rc" 'a no-access health matrix must not be green'
assert_grep 'real mobile role matrix through pause | prod | skip |' "$scratch/no-access/launch.md"
rc=0
OGM_TEST_RC_HEALTH=75 "$repo/ops/bin/ogm-qa-launch" --out "$scratch/starved" > /dev/null || rc=$?
assert_eq 1 "$rc" 'a host-starved health matrix must not be green'
assert_grep 'real mobile role matrix through pause | prod | skip |' "$scratch/starved/launch.md"
attention=$scratch/attention
rc=0
OGM_TEST_SKIP_BLOBS=1 "$repo/ops/bin/ogm-qa-launch" --out "$scratch/skip" --attention "$attention" > /dev/null || rc=$?
assert_eq 1 "$rc" "a skipped system test must exit 1"
assert_grep '# ogm-qa launch: NO-GO' "$scratch/skip/launch.md"
assert_grep '| S7 | blobs | hosted CPU match | local (temp) | skip | 1 passed, 0 failed, 1 skipped: auth-system.spec.ts 844x390 hosted Blobs starts a CPU match' "$scratch/skip/launch.md"
assert_grep "ogm-qa launch NO-GO on" "$attention"

# A failing test no row names still fails the run.
rc=0
OGM_TEST_NEW_FAIL=1 "$repo/ops/bin/ogm-qa-launch" --out "$scratch/unmatched" > /dev/null || rc=$?
assert_eq 1 "$rc" "a failing test outside every row must exit 1"
assert_grep '| - | system | auth-system: tests no row covers | local (temp) | fail | 0 passed, 2 failed, 0 skipped' "$scratch/unmatched/launch.md"

# Playwright failing with every test green (a web server crash after the tests, say) still fails the run.
rc=0
OGM_TEST_RC_PLAYWRIGHT=1 "$repo/ops/bin/ogm-qa-launch" --out "$scratch/rc" > /dev/null || rc=$?
assert_eq 1 "$rc" "a failing Playwright exit must exit 1"
assert_grep '| - | system | new-game: Playwright run | local (temp) | fail | exit 1 |' "$scratch/rc/launch.md"

# No QA session: every prod check behind it fails without running, and the system suite still runs.
: > "$OGM_TEST_CALLS"
rc=0
OGM_TEST_RC_SESSION=1 "$repo/ops/bin/ogm-qa-launch" --out "$scratch/nosession" > /dev/null || rc=$?
assert_eq 1 "$rc" "a failed QA session must exit 1"
assert_grep '| S6 | Minerals/Gas | consuming job refused at the limit | prod | fail | no QA session' "$scratch/nosession/launch.md"
assert_not_grep 'qa-energy-budget' "$OGM_TEST_CALLS"
assert_grep '| S3 | review | verdict and note recorded | local (temp) | pass |' "$scratch/nosession/launch.md"

# A failed build fails every system row instead of running Playwright against stale output.
: > "$OGM_TEST_CALLS"
rc=0
OGM_TEST_RC_BUILD=1 "$repo/ops/bin/ogm-qa-launch" --out "$scratch/nobuild" > /dev/null || rc=$?
assert_eq 1 "$rc" "a failed build must exit 1"
assert_grep '| S1 | New Game | New Game admission, both sizes | local (temp) | fail | no Playwright report (exit build failed)' "$scratch/nobuild/launch.md"
assert_not_grep 'playwright' "$OGM_TEST_CALLS"

# Two runs started in the same second get their own folders, so neither's rows reach the other's table.
"$repo/ops/bin/ogm-qa-launch" > /dev/null &
"$repo/ops/bin/ogm-qa-launch" > /dev/null
wait
runs=("$OGM_QA_ROOT"/launch/*/launch.md)
assert_eq 2 "${#runs[@]}" "each default run must get its own folder"

printf 'qa-launch: ok\n'
