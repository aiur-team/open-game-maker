#!/usr/bin/env bash
# ogm-qa-review-hook against a scratch repository and a fake gm: every deploy runs the paid-API check (#1221), and one
# on a player's boot path plays every published game (#1272); a deploy
# that leaves the review screens and API alone runs nothing else; one that touches them refreshes the QA session and runs the E2E; a failing E2E wakes the Executor with
# one line in the attention file, and a passing one leaves it alone.

set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
hook=$repo/ops/bin/ogm-qa-review-hook
export OGM_QA_ROOT=$scratch/state

stack=$scratch/stack
git init -q "$stack"
commit() {
  mkdir -p "$stack/$(dirname -- "$1")"
  printf '%s\n' "$RANDOM" >> "$stack/$1"
  git -C "$stack" add -A
  git -C "$stack" -c user.name=t -c user.email=t@example.test commit -qm "$1"
  git -C "$stack" rev-parse HEAD
}
base=$(commit README.md)
other=$(commit apps/web/src/routes/profile/Profile.tsx)
review=$(commit apps/web/src/routes/review/RoundReviews.tsx)
api=$(commit services/api/src/review-rounds/routes.ts)

# The fake gm records its arguments and passes or fails on demand.
cat > "$scratch/gm" << 'GM'
#!/usr/bin/env bash
[[ ${OGM_QA_BROWSER_CACHE:-} == 1 ]] && printf '%s\n' "$*" >> "$OGM_TEST_CALLS" || exit 64
[[ -z ${OGM_TEST_GAPS:-} ]] || printf '%s\n' "$OGM_TEST_GAPS" >&2
if [[ $2 == publish-review-check && ${OGM_TEST_REQUIRE_QUEUED:-0} == 1 && ! -s $OGM_TEST_HEALTH_QUEUE ]]; then
  exit 2
fi
rc=$OGM_TEST_RC
[[ $2 == voice-e2e ]] && rc=${OGM_TEST_RC_VOICE:-$OGM_TEST_RC}
[[ $2 == ticket-chat ]] && rc=${OGM_TEST_RC_CHAT:-$OGM_TEST_RC}
name=qa-$2
[[ $2 == review-e2e && " $* " == *" --creator-only "* ]] && name=qa-review-creator-e2e
[[ $2 == ticket-chat && " $* " == *" --creator-only "* ]] && name=qa-ticket-chat-creator
printf 'exit=%s %s\n' "$rc" "$name"
exit "$rc"
GM
printf '#!/usr/bin/env bash\necho session >> "$OGM_TEST_CALLS"\n' > "$scratch/session"
# The fake game boot check (#1197) records its call and passes unless OGM_TEST_RC_BOOT says otherwise.
printf '#!/usr/bin/env bash\necho game-boot >> "$OGM_TEST_CALLS"\nexit "${OGM_TEST_RC_BOOT:-0}"\n' > "$scratch/boot"
# The fake paid-API check (#1221) records its call in its own file and passes unless OGM_TEST_RC_PAID says otherwise.
printf '#!/usr/bin/env bash\necho paid-apis >> "$OGM_TEST_PAID"\nprintf "exit=%%s qa-paid-apis\\n" "${OGM_TEST_RC_PAID:-0}"\nexit "${OGM_TEST_RC_PAID:-0}"\n' > "$scratch/paid"
# The fake play check (#1272) records its arguments; failing, it writes its own per-game line, as the real one does.
cat > "$scratch/play" << 'PLAY'
#!/usr/bin/env bash
printf 'game-play %s\n' "$*" >> "$OGM_TEST_CALLS"
rc=${OGM_TEST_RC_PLAY:-0}
# A host problem that clears: the first play exits 75, the later one passes.
if [[ -n ${OGM_TEST_HOST_ONCE:-} ]]; then
  [[ -e $OGM_TEST_HOST_ONCE ]] || { touch "$OGM_TEST_HOST_ONCE"; rc=75; }
fi
while (($#)); do
  [[ $1 == --attention ]] && ((rc == 1)) && printf 'qa-game-play failed: blobs build_1: bridge error; trace hello\n' >> "$2"
  shift
done
[[ -n ${OGM_TEST_PLAY_INCONCLUSIVE:-} ]] && printf 'blobs build_1: inconclusive-host: phone: renderer starved\n'
[[ -n ${OGM_TEST_PLAY_OTHER_HOST:-} ]] && printf 'castle build_2: check/host problem: scoped build access unavailable; not a game failure, played again later\n'
printf 'exit=%s qa-game-play\n' "$rc"
exit "$rc"
PLAY
chmod +x "$scratch/gm" "$scratch/session" "$scratch/boot" "$scratch/paid" "$scratch/play"
export OGM_QA_GM=$scratch/gm OGM_QA_SESSION_CMD=$scratch/session OGM_TEST_CALLS=$scratch/calls
export OGM_QA_TEST_GAMES=true OGM_QA_GAME_BOOT=$scratch/boot OGM_QA_PAID_APIS=$scratch/paid OGM_TEST_PAID=$scratch/paid-calls
export OGM_QA_GAME_PLAY=$scratch/play
printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$*" >> "$OGM_TEST_HEALTH"\nexit "${OGM_TEST_RC_HEALTH:-0}"\n' > "$scratch/health"
chmod +x "$scratch/health"
export OGM_QA_GAME_HEALTH=$scratch/health OGM_TEST_HEALTH=$scratch/health-calls
printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$*" >> "$OGM_TEST_HEALTH_QUEUE"\n' > "$scratch/health-queue"
chmod +x "$scratch/health-queue"
export OGM_QA_GAME_HEALTH_QUEUE=$scratch/health-queue OGM_TEST_HEALTH_QUEUE=$scratch/health-queue-calls
printf '#!/usr/bin/env bash\necho executor-notify >> "$OGM_TEST_CALLS"\nexit "${OGM_TEST_RC_NOTIFY:-0}"\n' > "$scratch/notify"
chmod +x "$scratch/notify"
export OGM_QA_EXECUTOR_NOTIFY=$scratch/notify
printf '#!/usr/bin/env bash\necho phone-performance >> "$OGM_TEST_PHONE"\nexit "${OGM_TEST_RC_PHONE:-0}"\n' > "$scratch/phone"
chmod +x "$scratch/phone"
export OGM_QA_PHONE_PERFORMANCE=$scratch/phone OGM_TEST_PHONE=$scratch/phone-calls
printf '#!/usr/bin/env bash\necho app-routes >> "$OGM_TEST_ROUTES"\nexit "${OGM_TEST_RC_ROUTES:-0}"\n' > "$scratch/app-routes"
chmod +x "$scratch/app-routes"
export OGM_QA_APP_ROUTES=$scratch/app-routes OGM_TEST_ROUTES=$scratch/routes-calls
printf '#!/usr/bin/env bash\necho rooms >> "$OGM_TEST_CALLS"\nexit "${OGM_TEST_RC_ROOMS:-0}"\n' > "$scratch/rooms"
chmod +x "$scratch/rooms"
export OGM_QA_ROOMS=$scratch/rooms
attention=$scratch/attention
export OGM_QA_APP_ORIGIN=https://preview.example.test OGM_TEST_PREVIEW_SHA=1234567890123456789012345678901234567890
printf '%s\n' '#!/usr/bin/env bash' '[[ ${!#} == "$OGM_QA_APP_ORIGIN/ogm-build.json" ]] || exit 1' \
  'printf "{\"sha\":\"%s\"}\n" "$OGM_TEST_PREVIEW_SHA"' > "$scratch/curl"
chmod +x "$scratch/curl"
export PATH=$scratch:$PATH

source "$test_dir/fixtures/qa-review-hook/retry.sh"

# No review path changed: only the paid-API check runs, on a fresh session, and passes without a wake.
: > "$scratch/calls"
OGM_TEST_RC=0 "$hook" "$base" "$other" --repo "$stack" --attention "$attention" > "$scratch/out"
assert_eq 'exit=0 qa-paid-apis' "$(cat "$scratch/out")" 'an unrelated deploy runs only the paid-API check'
assert_eq session "$(cat "$scratch/calls")" 'the paid-API check gets a session and no E2E'
assert_eq paid-apis "$(cat "$scratch/paid-calls")" 'the paid-API check runs on every deploy'
assert_eq phone-performance "$(cat "$scratch/phone-calls")" 'phone performance runs on every deploy'
assert_grep "--repo $stack" "$scratch/health-calls"
short=$(git -C "$stack" rev-parse --short=12 "$other")
assert_grep 'exit=0 qa-paid-apis' "$OGM_QA_ROOT/paid-apis/$short.log"
[[ ! -e $attention ]] || fail 'a passing paid-API check woke the Executor'
set +e
OGM_TEST_RC=0 OGM_TEST_RC_PHONE=1 "$hook" "$base" "$other" --repo "$stack" --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a performance budget miss fails the deploy hook'
assert_grep "qa-phone-performance failed on $short" "$attention"
rm -f "$attention"
set +e
OGM_TEST_RC=0 OGM_TEST_RC_HEALTH=1 "$hook" "$base" "$other" --repo "$stack" --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a failed game-health check fails the deploy hook'
assert_grep 'Game health run incomplete or failed' "$attention"
rm -f "$attention"
OGM_TEST_RC=0 OGM_TEST_RC_HEALTH=3 "$hook" "$base" "$other" --repo "$stack" --attention "$attention" > "$scratch/out"
[[ ! -e $attention ]] || fail 'no-access status must not raise a repeated health alert'
# A game's paid call that is no longer refused fails the deploy and wakes the Executor.
set +e
OGM_TEST_RC=0 OGM_TEST_RC_PAID=1 "$hook" "$base" "$other" --repo "$stack" --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a paid-API refusal regression fails the deploy hook'
assert_grep "qa-paid-apis failed on $short (exit 1): $OGM_QA_ROOT/paid-apis/$short.log" "$attention"
rm -f "$attention"

# A notifier change runs the real feed-to-row check and reports a failed check.
from=$(git -C "$stack" rev-parse HEAD)
to=$(commit services/api/src/executor-thread/notify.ts)
: > "$scratch/calls"
set +e
OGM_TEST_RC=0 OGM_TEST_RC_NOTIFY=1 "$hook" "$from" "$to" --repo "$stack" --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a missing executor notification fails the deploy hook'
assert_grep 'executor-notify' "$scratch/calls"
assert_grep 'qa-executor-notify failed on' "$attention"
rm -f "$attention"

from=$to
to=$(commit services/rooms/src/game-room.ts)
: > "$scratch/calls"
OGM_TEST_RC=0 "$hook" "$from" "$to" --repo "$stack" --attention "$attention" > "$scratch/out"
assert_eq 1 "$(grep -cx rooms "$scratch/calls")" 'a room deploy runs the rooms check'
assert_grep 'exit=0 qa-rooms-e2e' "$scratch/out"
[[ ! -e $attention ]] || fail 'a passing rooms check woke the Executor'
set +e
OGM_TEST_RC=0 OGM_TEST_RC_ROOMS=1 "$hook" "$from" "$to" --repo "$stack" --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a failed rooms journey fails the deploy hook'
assert_grep 'qa-rooms-e2e failed on' "$attention"
rm -f "$attention"

# Each New Game dependency triggers preflight, and the daily run does so without a change.
for path in templates/game-2d/src/main.ts packages/game-repo-template/src/repo.ts services/api/src/games/routes.ts services/commit/src/server.ts; do
  from=$(git -C "$stack" rev-parse HEAD)
  to=$(commit "$path")
  : > "$scratch/calls"
  OGM_TEST_RC=0 "$hook" "$from" "$to" --repo "$stack" > /dev/null
  assert_eq 1 "$(grep -Fxc 'qa new-game-e2e --preflight' "$scratch/calls")" 'the deploy runs read-only New Game preflight'
done
# A games-serving change runs the cache check and logs/alerts failures independently of New Game.
from=$(git -C "$stack" rev-parse HEAD)
to=$(commit services/games-host/src/server.ts)
: > "$scratch/calls"
OGM_TEST_RC=0 "$hook" "$from" "$to" --repo "$stack" --attention "$attention" > "$scratch/out"
assert_grep 'qa games-cache --game blobs --json' "$scratch/calls"
assert_grep 'exit=0 qa-games-cache' "$scratch/out"
short=$(git -C "$stack" rev-parse --short=12 "$to")
assert_grep 'exit=0 qa-games-cache' "$OGM_QA_ROOT/games-cache/$short.log"
assert_grep 'game-boot' "$scratch/calls"
# A games-serving deploy after which a published game's entry script 404s fails and wakes the Executor (#1197).
from=$to
to=$(commit services/api/src/builds/cache-plan.ts)
: > "$attention"
set +e
OGM_TEST_RC=0 OGM_TEST_RC_BOOT=1 "$hook" "$from" "$to" --repo "$stack" --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a game that no longer boots fails the deploy hook'
assert_grep 'qa-game-boot failed on' "$attention"
assert_grep 'exit=0 qa-games-cache' "$scratch/out"
from=$to
to=$(commit services/api/src/builds/publish.ts)
: > "$scratch/calls"
set +e
OGM_TEST_RC=1 "$hook" "$from" "$to" --repo "$stack" --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a failing games-cache check fails the deploy hook'
assert_grep 'qa-games-cache failed on' "$attention"
assert_grep 'exit=1 qa-games-cache' "$scratch/out"
short=$(git -C "$stack" rev-parse --short=12 "$to")
assert_grep 'exit=1 qa-games-cache' "$OGM_QA_ROOT/games-cache/$short.log"
: > "$attention"
: > "$scratch/calls"
OGM_TEST_RC=0 "$hook" "$to" "$to" --daily --repo "$stack" > /dev/null
assert_eq 1 "$(grep -Fxc 'qa new-game-e2e --preflight' "$scratch/calls")" 'the daily run checks setup without creating games'
: > "$scratch/calls"
set +e
OGM_TEST_RC=1 "$hook" "$to" "$to" --daily --repo "$stack" > /dev/null
rc=$?
set -e
assert_eq 1 "$rc" 'a failing daily preflight fails'
assert_grep 'qa-new-game-preflight failed on' "$attention"
rm -f "$attention"
: > "$scratch/calls"

# Every game publish also checks that all published games still boot, and a broken one wakes the Executor.
: > "$scratch/calls"
: > "$scratch/health-queue-calls"
OGM_TEST_RC=0 OGM_TEST_REQUIRE_QUEUED=1 "$hook" --game-publish blobs build_1 --repo "$stack" --attention "$attention" > "$scratch/out"
assert_grep '--game blobs --build build_1' "$scratch/health-queue-calls"
assert_grep 'exit=0 qa-game-boot' "$scratch/out"
set +e
OGM_TEST_RC=0 OGM_TEST_RC_BOOT=1 "$hook" --game-publish blobs build_1 --repo "$stack" --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a publish that leaves a game unbootable fails'
assert_grep 'qa-game-boot failed after publishing blobs' "$attention"
rm -f "$attention"
: > "$scratch/calls"

# An explicitly recorded no-review disposition still plays the build without a missing-review alert.
: > "$scratch/calls"
OGM_TEST_RC=0 "$hook" --game-publish blobs build_1 --repo "$stack" --attention "$attention" --skip-review-check > "$scratch/out"
if grep -q 'qa publish-review-check' "$scratch/calls"; then fail 'no-review disposition ran review verification'; fi
assert_grep 'game-play --game blobs --build build_1' "$scratch/calls"
assert_grep 'exit=0 qa-game-play' "$OGM_QA_ROOT/game-publish/build_1.play.log"

# A publish plays the published game in the production shell (#1272); a game stuck before its first frame fails the
# publish, and the play check's own line (trace, stills) is the only wake.
OGM_TEST_RC=0 "$hook" --game-publish blobs build_1 --repo "$stack" --attention "$attention" > "$scratch/out"
assert_grep 'exit=0 qa-game-play' "$scratch/out"
assert_grep "game-play --game blobs --build build_1 --repo $stack --attention $attention" "$scratch/calls"
set +e
OGM_TEST_RC=0 OGM_TEST_RC_PLAY=1 "$hook" --game-publish blobs build_1 --repo "$stack" --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a published game that does not play fails the publish hook'
assert_eq 'qa-game-play failed: blobs build_1: bridge error; trace hello' "$(cat "$attention")" 'one line, from the play check'
rm -f "$attention"
# A play check that crashed (or was misused) wrote no line of its own: the hook writes one.
set +e
OGM_TEST_RC=0 OGM_TEST_RC_PLAY=70 "$hook" --game-publish blobs build_1 --repo "$stack" --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a crashed play check fails the publish hook'
assert_grep 'qa-game-play failed after publishing blobs (exit 70)' "$attention"
rm -f "$attention"
: > "$scratch/calls"
# A host problem (exit 75, #1777) is never a game failure: the hook plays it again later, and a second 75 leaves one
# incomplete line, not a failure.
export OGM_QA_HOST_RETRY_SEC=0
OGM_TEST_RC=0 OGM_TEST_HOST_ONCE=$scratch/host-once "$hook" --game-publish blobs build_1 --repo "$stack" --attention "$attention" > "$scratch/out"
assert_eq 2 "$(grep -c '^game-play' "$scratch/calls")" 'a host problem is played again later'
assert_grep 'exit=0 qa-game-play' "$scratch/out"
[[ ! -e $attention ]] || fail 'a host problem that cleared woke the Executor'
set +e
OGM_TEST_RC=0 OGM_TEST_RC_PLAY=75 "$hook" --game-publish blobs build_1 --repo "$stack" --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a host problem that outlasts the later play is no pass'
assert_grep 'exit=75 qa-game-play' "$scratch/out"
assert_grep 'qa-game-play incomplete after publishing blobs: check/host problem, not a game failure (exit 75)' "$attention"
grep -q 'failed' "$attention" && fail 'a host problem was reported as a game failure'
rm -f "$attention" "$scratch/host-once"
# A build the play check counted as inconclusive-host gets its one line from that check (#2150), none from the hook.
set +e
OGM_TEST_RC=0 OGM_TEST_RC_PLAY=75 OGM_TEST_PLAY_INCONCLUSIVE=1 "$hook" --game-publish blobs build_1 --repo "$stack" --attention "$attention" > "$scratch/out"
set -e
[[ ! -e $attention ]] || fail 'the hook repeated the attention line for an inconclusive build'
# Another game's plain host problem in the same run still gets the hook's line.
set +e
OGM_TEST_RC=0 OGM_TEST_RC_PLAY=75 OGM_TEST_PLAY_INCONCLUSIVE=1 OGM_TEST_PLAY_OTHER_HOST=1 "$hook" --game-publish blobs build_1 --repo "$stack" --attention "$attention" > "$scratch/out"
set -e
assert_grep 'qa-game-play incomplete after publishing blobs' "$attention"
rm -f "$attention"
: > "$scratch/calls"

# The 2026-11-22 causes lived in the bridge contract (#1252), the shell's frame (#1267) and publishing (#1266): each
# plays every game after deploy, on the deploy's session. A deploy that leaves the boot path alone does not (above).
for path in packages/contracts/src/bridge.ts apps/web/src/features/editor/frame.ts services/api/src/builds/cache-plan.ts \
  packages/sdk/src/bridge.ts packages/host/src/frame.ts; do
  from=$(git -C "$stack" rev-parse HEAD)
  to=$(commit "$path")
  : > "$scratch/calls"
  OGM_TEST_RC=0 "$hook" "$from" "$to" --repo "$stack" --attention "$attention" > "$scratch/out"
  assert_grep "game-play --repo $stack --attention $attention" "$scratch/calls"
  assert_grep 'exit=0 qa-game-play' "$scratch/out"
done
assert_eq session "$(head -n 1 "$scratch/calls")" 'the play check runs on a fresh session'
from=$(git -C "$stack" rev-parse HEAD)
to=$(commit apps/web/src/routes/game/GameScreen.tsx)
set +e
OGM_TEST_RC=0 OGM_TEST_RC_PLAY=1 "$hook" "$from" "$to" --repo "$stack" --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a game that no longer plays fails the deploy hook'
assert_grep 'exit=1 qa-game-play' "$scratch/out"
assert_eq 'qa-game-play failed: blobs build_1: bridge error; trace hello' "$(cat "$attention")" 'only the per-game line'
rm -f "$attention"
: > "$scratch/calls"
OGM_TEST_RC=0 OGM_TEST_HOST_ONCE=$scratch/host-once "$hook" "$from" "$to" --repo "$stack" --attention "$attention" > "$scratch/out"
assert_eq 2 "$(grep -c '^game-play' "$scratch/calls")" 'a deploy host problem is played again later'
assert_grep 'exit=0 qa-game-play' "$scratch/out"
[[ ! -e $attention ]] || fail 'a deploy host problem that cleared woke the Executor'
set +e
OGM_TEST_RC=0 OGM_TEST_RC_PLAY=75 "$hook" "$from" "$to" --repo "$stack" --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a deploy host problem that outlasts the later play is no pass'
grep -qE 'qa-game-play incomplete on [0-9a-f]+: check/host problem, not a game failure \(exit 75\)' "$attention" ||
  fail 'a deploy host problem left no incomplete line'
grep -q 'failed' "$attention" && fail 'a deploy host problem was reported as a game failure'
rm -f "$attention" "$scratch/host-once"
: > "$scratch/calls"

# A review screen changed and the E2E passes: a fresh session, the E2E for the deployed SHA, no wake.
OGM_TEST_RC=0 "$hook" "$other" "$review" --repo "$stack" --attention "$attention" > "$scratch/out"
short=$(git -C "$stack" rev-parse --short=12 "$review")
assert_eq "session
qa review-e2e --creator-only --sha $short --out $stack/assets-local/review/app/qa-e2e/$short" "$(cat "$scratch/calls")" 'review deploy runs the E2E'
assert_eq 'exit=0 qa-review-creator-e2e
exit=0 qa-paid-apis' "$(cat "$scratch/out")" 'passes the E2E result line on'
[[ ! -e $attention ]] || fail 'a passing run woke the Executor'

# The review API changed and the E2E fails: exit 1 and one attention line naming the SHA and the log.
: > "$scratch/calls"
set +e
OGM_TEST_RC=1 "$hook" "$review" "$api" --repo "$stack" --attention "$attention" > "$scratch/out"
rc=$?
set -e
short=$(git -C "$stack" rev-parse --short=12 "$api")
assert_eq 1 "$rc" 'a failing E2E exits 1'
assert_eq 'exit=1 qa-review-creator-e2e
exit=0 qa-paid-apis' "$(cat "$scratch/out")" 'passes the failing result line on'
assert_eq 1 "$(wc -l < "$attention")" 'one attention line'
assert_grep "qa-review-creator-e2e failed on $short (exit 1): $OGM_QA_ROOT/review-e2e/$short.log" "$attention"
assert_grep 'exit=1 qa-review-creator-e2e' "$OGM_QA_ROOT/review-e2e/$short.log"

# Every part of the deck triggers the run, not only files named review.
for path in apps/web/src/features/worker-builds/SwipeVerdict.tsx apps/web/src/features/commands-inbox/commands.ts \
  apps/web/src/app/StudioMenu.tsx services/api/src/commands/routes.ts services/api/src/previews/routes.ts \
  services/api/src/qa/routes.ts services/api/src/worker-progress/routes.ts services/api/src/blobs/review-url.ts \
  services/api/src/blob-proxy/routes.ts; do
  from=$(git -C "$stack" rev-parse HEAD)
  to=$(commit "$path")
  : > "$scratch/calls"
  OGM_TEST_RC=0 "$hook" "$from" "$to" --repo "$stack" > /dev/null
  assert_grep 'qa review-e2e' "$scratch/calls"
done

# The ticket chat changed (#1417): its round trip runs after the review E2E on the same session, and a failing round
# trip wakes the Executor with its own line.
from=$(git -C "$stack" rev-parse HEAD)
to=$(commit apps/web/src/features/worker-builds/TicketConversation.tsx)
short=$(git -C "$stack" rev-parse --short=12 "$to")
: > "$scratch/calls"
: > "$attention"
set +e
OGM_TEST_RC=0 OGM_TEST_RC_CHAT=1 "$hook" "$from" "$to" --repo "$stack" --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a failing ticket chat round trip fails the deploy hook'
assert_eq "session
qa review-e2e --creator-only --sha $short --out $stack/assets-local/review/app/qa-e2e/$short
qa ticket-chat --creator-only" "$(cat "$scratch/calls")" 'review and ticket chat runs, one session'
assert_eq "exit=0 qa-review-creator-e2e
exit=1 qa-ticket-chat-creator
exit=0 qa-paid-apis" "$(cat "$scratch/out")" 'the ticket chat result line'
assert_eq 1 "$(wc -l < "$attention")" 'only the ticket chat run wakes the Executor'
assert_grep "qa-ticket-chat-creator failed on $short (exit 1): $OGM_QA_ROOT/ticket-chat/$short.log" "$attention"
rm -f "$attention"

# Every part of the ticket chat triggers it: the composer, the API routes behind it and the aiur client.
for path in apps/web/src/features/build-chat/AiurComposer.tsx services/api/src/build-chat/attachments.ts \
  services/api/src/worker-progress/routes.ts services/api/src/qa/ticket-chat.ts services/api/src/commands/scope.ts \
  packages/aiur-client/src/client.ts; do
  from=$(git -C "$stack" rev-parse HEAD)
  to=$(commit "$path")
  : > "$scratch/calls"
  OGM_TEST_RC=0 OGM_TEST_PREVIEW_SHA=$to "$hook" "$from" "$to" --repo "$stack" > /dev/null
  assert_grep 'qa ticket-chat' "$scratch/calls"
done

preview_short=${OGM_TEST_PREVIEW_SHA:0:12}
voice_args="--origin $OGM_QA_APP_ORIGIN --sha $OGM_TEST_PREVIEW_SHA"
voice_runs() {
  printf '%s\n' "qa voice-e2e --browser chromium $voice_args --out $stack/assets-local/review/app/voice-e2e/$preview_short-$1" \
    "qa voice-e2e --browser webkit $voice_args --out $stack/assets-local/review/app/voice-e2e-webkit/$preview_short-$1"
}
from=$(git -C "$stack" rev-parse HEAD)
to=$(commit services/voice-host/lib/ogm_voice/transport.ex)
: > "$scratch/calls"
OGM_TEST_RC=0 "$hook" "$from" "$to" --repo "$stack" --attention "$attention" > "$scratch/out"
assert_eq "$(printf '%s\n' session "$(voice_runs "${to:0:12}")")" "$(cat "$scratch/calls")" 'both browsers use the served preview SHA'
assert_eq "$(printf 'exit=0 %s\n' qa-voice-e2e qa-voice-webkit-e2e qa-paid-apis)" "$(cat "$scratch/out")" 'passes both voice result lines on'
while read -r path; do
  [[ $path == */ ]] && path=${path}x.ts
  from=$(git -C "$stack" rev-parse HEAD)
  to=$(commit "$path")
  : > "$scratch/calls"
  OGM_TEST_RC=0 OGM_TEST_PREVIEW_SHA=$to "$hook" "$from" "$to" --repo "$stack" > /dev/null
  assert_grep 'qa voice-e2e' "$scratch/calls"
done < "$repo/ops/voice-paths"
# A deploy touching both runs both on one session; a failing voice run wakes the Executor with its own line.
from=$(git -C "$stack" rev-parse HEAD)
mkdir -p "$stack/services/voice-host/lib"
printf '%s\n' "$RANDOM" >> "$stack/apps/web/src/routes/review/RoundReviews.tsx"
printf '%s\n' "$RANDOM" >> "$stack/services/voice-host/lib/client.ex"
git -C "$stack" add -A
git -C "$stack" -c user.name=t -c user.email=t@example.test commit -qm both
to=$(git -C "$stack" rev-parse HEAD)
short=$(git -C "$stack" rev-parse --short=12 "$to")
: > "$scratch/calls"
: > "$attention"
rc=0
OGM_TEST_RC=0 OGM_TEST_RC_VOICE=1 "$hook" "$from" "$to" --repo "$stack" --attention "$attention" > "$scratch/out" || rc=$?
assert_eq 1 "$rc" 'a failing voice E2E exits 1'
review_run="qa review-e2e --creator-only --sha $short --out $stack/assets-local/review/app/qa-e2e/$short"
assert_eq "$(printf '%s\n' session "$review_run" "$(voice_runs "$short")")" "$(cat "$scratch/calls")" 'all runs share a session and review uses stack SHA'
assert_eq "$(printf '%s\n' 'exit=0 qa-review-creator-e2e' 'exit=1 qa-voice-e2e' 'exit=1 qa-voice-webkit-e2e' 'exit=0 qa-paid-apis')" "$(cat "$scratch/out")" 'every result line'
assert_eq 2 "$(wc -l < "$attention")" 'only the failing runs wake the Executor'
assert_grep "qa-voice-e2e failed on $preview_short (exit 1): $OGM_QA_ROOT/voice-e2e/$preview_short-$short.log" "$attention"
assert_grep "qa-voice-webkit-e2e failed on $preview_short (exit 1): $OGM_QA_ROOT/voice-webkit-e2e/$preview_short-$short.log" "$attention"
# A missing revision prevents both paid calls and leaves independent checks running.
: > "$scratch/calls"; : > "$attention"; rc=0
OGM_TEST_RC=0 OGM_TEST_PREVIEW_SHA=invalid "$hook" "$from" "$to" --repo "$stack" --attention "$attention" > "$scratch/out" 2> "$scratch/err" || rc=$?
assert_eq 1 "$rc" 'an invalid preview marker fails the hook'
assert_eq "$(printf '%s\n' session "$review_run")" "$(cat "$scratch/calls")" 'an invalid marker leaves the review check running'
assert_grep 'could not read the deployed preview SHA' "$attention"
source "$test_dir/fixtures/qa-review-hook/preview-voice.sh"
# A run that hangs is cut off, fails, and wakes the Executor rather than holding the next deploy's check.
printf '#!/usr/bin/env bash\nsleep 30\n' > "$scratch/hang"
chmod +x "$scratch/hang"
from=$(git -C "$stack" rev-parse HEAD)
to=$(commit packages/voice-client/src/dictation.ts)
: > "$attention"
rc=0
OGM_QA_GM=$scratch/hang OGM_QA_TIMEOUT_SEC=1 OGM_TEST_PREVIEW_SHA=$to "$hook" "$from" "$to" --repo "$stack" --attention "$attention" > "$scratch/out" || rc=$?
assert_eq 1 "$rc" 'a hung E2E fails'
assert_grep 'exit=124 qa-voice-e2e' "$scratch/out"
assert_grep 'qa-voice-e2e failed on' "$attention"

# The session cannot be minted: no E2E, exit 1, and the Executor is woken.
from=$(git -C "$stack" rev-parse HEAD)
to=$(commit apps/web/src/routes/review/RoundMedia.tsx)
printf '#!/usr/bin/env bash\necho session >> "$OGM_TEST_CALLS"\nexit 1\n' > "$scratch/session"
: > "$scratch/calls"
: > "$attention"
set +e
OGM_TEST_RC=0 "$hook" "$from" "$to" --repo "$stack" --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a failed session exits 1'
assert_eq session "$(cat "$scratch/calls")" 'no E2E without a session'
assert_eq 1 "$(wc -l < "$attention")" 'a failed session wakes the Executor'

# A catalogue change starts the exhaustive check after the fast deployment checks, with its own timeout.
printf '#!/usr/bin/env bash\necho session >> "$OGM_TEST_CALLS"\n' > "$scratch/session"
printf '#!/usr/bin/env bash\necho "catalogue-queue $*" >> "$OGM_TEST_CALLS"\nexit "${OGM_TEST_RC_QUEUE:-0}"\n' > "$scratch/catalogue-queue"
chmod +x "$scratch/catalogue-queue"
export OGM_QA_CATALOGUE_QUEUE=$scratch/catalogue-queue
from=$(git -C "$stack" rev-parse HEAD)
to=$(commit apps/web/src/routes/catalogue/CatalogueScreen.tsx)
: > "$scratch/calls"
: > "$attention"
OGM_TEST_RC=0 "$hook" "$from" "$to" --repo "$stack" --attention "$attention" > "$scratch/out"
assert_grep 'catalogue-queue' "$scratch/calls"
assert_eq 'exit=0 qa-paid-apis
exit=0 qa-catalogue-queued' "$(cat "$scratch/out")" 'catalogue is queued after the fast check'

# The web publisher handles game health and catalogue separately. Its synchronous checks still decide the QA verdict.
web_to=$(commit packages/voice-client/src/session.ts)
: > "$OGM_TEST_CALLS"
: > "$OGM_TEST_HEALTH"
: > "$OGM_TEST_PHONE"
: > "$OGM_TEST_ROUTES"
: > "$attention"
OGM_TEST_RC=0 OGM_TEST_RC_HEALTH=1 OGM_TEST_RC_QUEUE=1 "$hook" "$from" "$web_to" --web --repo "$stack" --attention "$attention" > "$scratch/out"
[[ ! -s $OGM_TEST_HEALTH ]] || fail 'the web hook repeated game health'
assert_not_grep 'catalogue-queue' "$OGM_TEST_CALLS"
assert_not_grep 'voice-e2e' "$OGM_TEST_CALLS"
assert_eq phone-performance "$(cat "$OGM_TEST_PHONE")" 'the web hook checks phone performance'
assert_eq app-routes "$(cat "$OGM_TEST_ROUTES")" 'the web hook checks app routes'
[[ ! -s $attention ]] || fail 'a passing web hook woke the Executor'
rc=0
OGM_TEST_RC=0 OGM_TEST_RC_ROUTES=1 "$hook" "$from" "$web_to" --web --repo "$stack" --attention "$attention" > "$scratch/out" || rc=$?
assert_eq 1 "$rc" 'an app route failure fails the web hook'
assert_grep 'qa-app-routes failed on' "$attention"

OGM_QA_GM=$scratch/hang timeout 10 "$hook" "$from" "$to" --repo "$stack" > "$scratch/out" ||
  fail 'a long catalogue audit must not hold the deployment hook'
assert_grep 'exit=0 qa-catalogue-queued' "$scratch/out"
set +e
OGM_TEST_RC=0 OGM_TEST_RC_QUEUE=1 "$hook" "$from" "$to" --repo "$stack" --attention "$attention" > "$scratch/out"
rc=$?
set -e
assert_eq 1 "$rc" 'a failed catalogue queue fails the hook'

for path in \
  apps/web/src/components/glass/asset-browser/GlassAssetBrowser.tsx \
  packages/asset-cards/data/style-families.json \
  services/api/src/app/principal.ts; do
  from=$(git -C "$stack" rev-parse HEAD)
  to=$(commit "$path")
  : > "$scratch/calls"
  OGM_TEST_RC=0 "$hook" "$from" "$to" --repo "$stack" --attention "$attention" > "$scratch/out"
  assert_grep 'catalogue-queue' "$scratch/calls"
  assert_grep 'exit=0 qa-catalogue-queued' "$scratch/out"
done

echo 'qa-review-hook: ok'
