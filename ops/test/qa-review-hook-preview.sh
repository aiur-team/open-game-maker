#!/usr/bin/env bash
# Preview deploys retain the hook's checks alongside the MVP's role and voice matrix.
set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
stack=$scratch/stack
git init -q "$stack"
commit() {
  local path
  for path in "$@"; do
    mkdir -p "$stack/$(dirname -- "$path")"
    printf '%s\n' "$RANDOM" >> "$stack/$path"
  done
  git -C "$stack" add -A
  git -C "$stack" -c user.name=t -c user.email=t@example.test commit -qm deploy
  git -C "$stack" rev-parse HEAD
}
base=$(commit README.md)

# All check commands refuse any inherited public override and record their call.
cat > "$scratch/check" <<'CHECK'
#!/usr/bin/env bash
[[ ${OGM_QA_APP_ORIGIN:-} == https://preview.example.test && ! ${OGM_QA_ALLOW_PUBLIC+x} && ! ${OGM_APP_ORIGIN+x} ]] || exit 98
name=${0##*/}
printf '%s %s\n' "$name" "$*" >> "$OGM_TEST_CALLS"
if [[ $name == phone && -n ${OGM_TEST_REPLACE_PREVIEW:-} ]]; then
  printf '%s\n' "$OGM_TEST_REPLACE_PREVIEW" > "$OGM_TEST_PREVIEW_FILE"
fi
[[ $name != session ]] || exit "${OGM_TEST_SESSION_RC:-0}"
[[ $name != phone || ${OGM_TEST_PHONE_RC:-0} != 3 ]] || echo 'nothing to compare: players already have this version'
[[ $name != phone ]] || exit "${OGM_TEST_PHONE_RC:-0}"
[[ $name != notify ]] || exit "${OGM_TEST_NOTIFY_RC:-0}"
[[ $name != paid || ${OGM_TEST_PAID_ENABLED:-0} != 1 ]] || echo "paid APIs during gameplay are on: nothing to refuse"
CHECK
chmod +x "$scratch/check"
for check in gm session health phone paid routes test-games rooms notify play boot queue; do
  ln -s check "$scratch/$check"
done
cat > "$scratch/curl" <<'CURL'
#!/usr/bin/env bash
[[ ${!#} == 'https://preview.example.test/ogm-build.json' ]] || exit 98
served=$OGM_TEST_PREVIEW_SHA
[[ -z ${OGM_TEST_PREVIEW_FILE:-} || ! -f $OGM_TEST_PREVIEW_FILE ]] || IFS= read -r served < "$OGM_TEST_PREVIEW_FILE"
printf '{"sha":"%s"}\n' "$served"
CURL
chmod +x "$scratch/curl"
export PATH=$scratch:$PATH OGM_TEST_CALLS=$scratch/calls OGM_QA_ROOT=$scratch/state OGM_ENV_DIR=$scratch/env
mkdir -p "$OGM_ENV_DIR"
printf 'OGM_WEB_PREVIEW_ORIGIN=https://preview.example.test\n' > "$OGM_ENV_DIR/web.env"
export OGM_QA_APP_ORIGIN=https://example.netlify.app OGM_QA_ALLOW_PUBLIC=1 OGM_APP_ORIGIN=https://example.netlify.app
assert_eq 'https://preview.example.test' "$("$repo/ops/bin/ogm-qa-origin" --preview)" 'configured preview overrides inherited origins'
export OGM_QA_GM=$scratch/gm OGM_QA_SESSION_CMD=$scratch/session OGM_QA_GAME_HEALTH=$scratch/health
export OGM_QA_PHONE_PERFORMANCE=$scratch/phone OGM_QA_PAID_APIS=$scratch/paid OGM_QA_APP_ROUTES=$scratch/routes
export OGM_QA_TEST_GAMES=$scratch/test-games OGM_QA_ROOMS=$scratch/rooms OGM_QA_EXECUTOR_NOTIFY=$scratch/notify
export OGM_QA_GAME_PLAY=$scratch/play OGM_QA_GAME_BOOT=$scratch/boot OGM_QA_CATALOGUE_QUEUE=$scratch/queue
hook=$repo/ops/bin/ogm-qa-review-hook
attention=$scratch/attention
run() {
  OGM_TEST_PREVIEW_SHA=$2 "$hook" "$1" "$2" --preview --repo "$stack" --attention "$attention" > "$scratch/out"
}
assert_every_deploy() {
  for name in phone-performance paid-apis app-routes test-games; do
    assert_grep "exit=0 qa-$name" "$scratch/out"
  done
  for name in game-health voice-e2e voice-webkit-e2e new-game-preflight blobs-online; do
    assert_grep "skip qa-$name:" "$scratch/out"
  done
}
# Consecutive unrelated deploys each get a result and log for every-deploy checks.
for file in NOTES.md CHANGES.md; do
  head=$(commit "$file")
  : > "$OGM_TEST_CALLS"
  run "$base" "$head"
  assert_every_deploy
  assert_grep "complete qa-preview-hook" "$scratch/out"
  for name in review-creator-e2e rooms-e2e games-cache executor-notify catalogue-check game-play; do
    assert_grep "skip qa-$name:" "$scratch/out"
  done
  for check in phone paid routes test-games; do
    assert_eq 1 "$(grep -c "^$check " "$OGM_TEST_CALLS")" "$check runs once per deploy"
  done
  for check in phone-performance-e2e paid-apis app-routes-e2e test-games-e2e; do
    [[ -f $OGM_QA_ROOT/$check/${head:0:12}.log ]] || fail "missing log for $check"
  done
  ! grep -q '^health ' "$OGM_TEST_CALLS" || fail 'repeated MVP role matrix'
  base=$head
done
# A single range matches every path-based check, including changes across intermediate commits.
commit apps/web/src/features/worker-builds/TicketConversation.tsx services/rooms/src/game-room.ts \
  services/games-host/src/main.ts services/api/src/executor-thread/notify.ts > /dev/null
head=$(commit apps/web/src/routes/catalogue/CatalogueScreen.tsx packages/voice-client/src/dictation.ts templates/game-2d/src/main.ts)
: > "$OGM_TEST_CALLS"
run "$base" "$head"
assert_every_deploy
for name in review-creator-e2e ticket-chat-creator rooms-e2e games-cache game-boot executor-notify catalogue-check game-play; do
  assert_grep "exit=0 qa-$name" "$scratch/out"
done
assert_grep 'gm qa review-e2e --creator-only' "$OGM_TEST_CALLS"
assert_grep 'gm qa ticket-chat --creator-only' "$OGM_TEST_CALLS"
assert_grep 'gm qa games-cache --game blobs --json' "$OGM_TEST_CALLS"
assert_grep 'gm qa catalogue-check' "$OGM_TEST_CALLS"
assert_grep 'complete qa-preview-hook' "$scratch/out"
assert_eq 'phone ' "$(head -n 2 "$OGM_TEST_CALLS" | tail -n 1)" 'every-deploy checks run before path-based checks'
assert_grep 'play --repo' <(tail -n 1 "$OGM_TEST_CALLS")
assert_grep '--exclude-game blobs --exclude-game goblin-cellar' "$OGM_TEST_CALLS"
! grep -Eq 'voice-e2e|new-game-e2e|^health |^queue ' "$OGM_TEST_CALLS" || fail 'duplicate check or uncapped worker'

# A failure does not suppress independent results, and a failed session is reported for every selected check.
rc=0
OGM_TEST_PHONE_RC=2 run "$base" "$head" || rc=$?
assert_eq 1 "$rc" 'phone check failure propagates'
assert_grep 'exit=2 qa-phone-performance' "$scratch/out"
assert_grep 'exit=0 qa-test-games' "$scratch/out"
assert_grep 'complete qa-preview-hook' "$scratch/out"
# Nothing to compare the speed with is no failure; the report says why (#5052).
OGM_TEST_PHONE_RC=3 run "$base" "$head"
assert_grep 'unchecked qa-phone-performance: players already have this version' "$scratch/out"
assert_not_grep 'exit=3 qa-phone-performance' "$scratch/out"
# With the aiur service stopped, the notice is unchecked and the MVP report asks for a check by hand. A fault stays one.
OGM_TEST_NOTIFY_RC=3 run "$base" "$head"
assert_grep 'unchecked qa-executor-notify: the aiur service is not running' "$scratch/out"
assert_not_grep 'exit=3 qa-executor-notify' "$scratch/out"
rc=0
OGM_TEST_NOTIFY_RC=1 run "$base" "$head" || rc=$?
assert_eq 1 "$rc" 'a failed notice fails the hook'
assert_grep 'exit=1 qa-executor-notify' "$scratch/out"
OGM_TEST_PAID_ENABLED=1 run "$base" "$head"
assert_grep 'skip qa-paid-apis: paid APIs during gameplay are on' "$scratch/out"
rc=0
OGM_TEST_SESSION_RC=1 run "$base" "$head" || rc=$?
assert_eq 1 "$rc" 'session failure propagates'
for name in phone-performance paid-apis app-routes test-games catalogue-check; do
  assert_grep "skip qa-$name: QA session" "$scratch/out"
done
assert_not_grep 'complete qa-preview-hook' "$scratch/out"

# A check that fails on a changed preview is skipped, without an alert blaming its old SHA.
: > "$attention"
rc=0
OGM_TEST_PHONE_RC=2 OGM_TEST_PREVIEW_FILE=$scratch/served OGM_TEST_REPLACE_PREVIEW=$base \
  run "$base" "$head" || rc=$?
assert_eq 1 "$rc" 'replacement makes the hook incomplete'
assert_grep 'skip qa-phone-performance: preview changed during check' "$scratch/out"
assert_not_grep 'complete qa-preview-hook' "$scratch/out"
[[ ! -s $attention ]] || fail 'stale check sent a failure alert'

# A newer preview or a public-only origin must not be used to run the checks.
: > "$OGM_TEST_CALLS"
rc=0
OGM_TEST_PREVIEW_SHA=$base "$hook" "$base" "$head" --preview --repo "$stack" > "$scratch/out" || rc=$?
assert_eq 1 "$rc" 'superseded preview reports incomplete'
assert_grep 'skip qa-paid-apis: preview' "$scratch/out"
assert_not_grep 'complete qa-preview-hook' "$scratch/out"
[[ ! -s $OGM_TEST_CALLS ]] || fail 'checks ran for the wrong preview'
for public in https://example.netlify.app https://example.netlify.app. https://public.example.test:8444; do
  rc=0
  printf 'OGM_WEB_PREVIEW_ORIGIN=%s\nOGM_PUBLIC_APP_ORIGIN=https://public.example.test\n' "$public" > "$OGM_ENV_DIR/web.env"
  "$repo/ops/bin/ogm-qa-origin" --preview > /dev/null 2>&1 || rc=$?
  assert_eq 65 "$rc" 'public origin refused before network access'
  rc=0
  run "$base" "$head" || rc=$?
  assert_eq 1 "$rc" 'public override cannot bypass preview mode'
done
[[ ! -s $OGM_TEST_CALLS ]] || fail 'checks ran against a public origin'
echo 'qa-review-hook-preview: ok'
