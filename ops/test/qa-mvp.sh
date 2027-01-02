#!/usr/bin/env bash
# ogm-qa-mvp (#3430) against fake checks, gm, gh and preview. A preview deploy must produce one report with a line per
# MVP item, one inbox line, and an issue filed or updated for each failure; a non-zero game health exit that only means
# "incomplete" must read unchecked, never pass. The host name never reaches the public issue.

set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
checkout=$scratch/checkout
git init -q "$checkout"
mkdir -p "$checkout/services/api/src/review-rounds"
printf 'initial\n' > "$checkout/services/api/src/review-rounds/route.ts"
git -C "$checkout" add .
git -C "$checkout" -c user.name=Tester -c user.email=test@example.test commit -qm first
sha=$(git -C "$checkout" rev-parse HEAD)
export OGM_QA_ROOT=$scratch/state OGM_ENV_DIR=$scratch/env OGM_QA_MVP_BIN=$scratch/bin OGM_TEST_CALLS=$scratch/calls OGM_PREVIEW_ONLY=1
export OGM_TEST_SERVED=$sha OGM_RAILWAY_STATE=$scratch/railway OGM_QA_ATTENTION=$scratch/inbox
mkdir -p "$OGM_QA_MVP_BIN" "$OGM_ENV_DIR" "$scratch/path"
printf 'OGM_QA_GAME_ID=g_qa\nOGM_QA_SESSION_COOKIE=secret\n' > "$OGM_ENV_DIR/qa.env"
printf 'OGM_PUBLIC_APP_ORIGIN=https://players.example.test\n' > "$OGM_ENV_DIR/web.env"

fake() {
  printf '#!/usr/bin/env bash\n%s\n' "$2" > "$1"
  chmod +x "$1"
}
fake "$OGM_QA_MVP_BIN/ogm-qa-origin" '[[ $1 == --preview && -z ${OGM_QA_ALLOW_PUBLIC:-} ]] || exit 64; printf "https://host.tailnet.test:8444\n"'
fake "$OGM_QA_MVP_BIN/ogm-qa-session" 'printf "session %s\n" "$*" >> "$OGM_TEST_CALLS"'
fake "$OGM_QA_MVP_BIN/ogm-qa-chat-session" '
printf "chat-session %s\n" "$*" >> "$OGM_TEST_CALLS"
[[ -z ${OGM_TEST_CHAT_SETUP_DOWN:-} ]] || { printf "cannot refresh chat session\n"; exit 1; }
touch "$OGM_ENV_DIR/qa-chat.env"'
fake "$OGM_QA_MVP_BIN/ogm-qa-health-sessions" 'printf "health-sessions %s\n" "$*" >> "$OGM_TEST_CALLS"; printf "renewed qa-maker@example.test\n"'
fake "$OGM_QA_MVP_BIN/ogm-qa-game-health" '
printf "health %s\n" "$*" >> "$OGM_TEST_CALLS"
case $* in
  *blobs*) printf "blobs player/iphone: check incomplete\n"; exit 2 ;;
  *goblin-cellar*) printf "P0 game health failed: goblin-cellar admin/iphone: HTTP 401 https://host.tailnet.test:8444/api/v1/me; frame wss://host.tailnet.test:8443/x; dns node.tail0.ts.net\n"; exit 1 ;;
esac'
fake "$OGM_QA_MVP_BIN/ogm-qa-blobs-online.ts" 'printf "online %s\n" "$*" >> "$OGM_TEST_CALLS"; printf "machine too slow\n"; exit 75'
fake "$scratch/gm" '
printf "gm %s\n" "$*" >> "$OGM_TEST_CALLS"
[[ ${OGM_QA_BROWSER_CACHE:-} == 1 ]] || exit 64
[[ -z ${OGM_QA_ALLOW_PUBLIC:-} && -z ${OGM_APP_ORIGIN:-} && $OGM_QA_APP_ORIGIN == https://host.tailnet.test:8444 ]] || exit 64
if [[ $* == *chat-e2e* ]]; then
  [[ -f $OGM_ENV_DIR/qa-chat.env ]] || exit 1
  if [[ $* == *"chat-e2e editor"* && -n ${OGM_TEST_CHAT_DISABLED:-} ]]; then
    printf "qa chat-e2e: unchecked: conversation unavailable\n"; exit 3
  fi
fi
if [[ $* == *new-game-e2e* && -n ${OGM_TEST_CHANGE_DURING_MVP:-} ]]; then
  printf "%s\n" "$OGM_TEST_CHANGE_DURING_MVP" > "$OGM_TEST_SERVED_FILE"
fi
[[ $* == *new-game-e2e* ]] && { printf "qa new-game-e2e: set OGM_INSTANCE_REPO in api.env\n"; exit 1; }
[[ $* == *catalogue-check* ]] && { printf "qa catalogue-check: deployment identity unavailable\n"; exit 3; }
exit 0'
fake "$OGM_QA_MVP_BIN/ogm-qa-review-hook" '
printf "hook %s\n" "$*" >> "$OGM_TEST_CALLS"
[[ $3 == --preview && $4 == --repo && -z ${OGM_QA_ALLOW_PUBLIC:-} && $OGM_QA_APP_ORIGIN == https://host.tailnet.test:8444 ]] || exit 64
printf "exit=0 qa-phone-performance\nexit=1 qa-paid-apis\nexit=0 qa-app-routes\nexit=0 qa-test-games\n"
printf "unchecked qa-executor-notify: the aiur service is not running\n"
if git -C "$5" diff --name-only "$1" "$2" -- services/api/src/review-rounds | grep -q .; then
    printf "exit=0 qa-review-creator-e2e\n"
else
    printf "skip qa-review-creator-e2e: no matching changes\n"
fi
[[ -z ${OGM_TEST_OMIT_RECEIPT:-} ]] || exit 0
printf "complete qa-preview-hook\n"
if [[ -n ${OGM_TEST_CHANGE_DURING_HOOK:-} ]]; then
    printf "%s\n" "$OGM_TEST_CHANGE_DURING_HOOK" > "$OGM_TEST_SERVED_FILE"
fi
exit 1'
# GitHub after a repository rename: the search behind `issue list` finds nothing and exits 0; the REST list still works.
# issues.json holds the open issues; comments and new issues change it.
cat > "$scratch/gh" <<'GH'
#!/usr/bin/env bash
printf 'gh %s\n' "$*" >> "$OGM_TEST_CALLS"
issues=$OGM_TEST_ISSUES
change() { jq "$@" "$issues" > "$issues.new" && mv "$issues.new" "$issues"; }
case "$1 $2" in
  'issue list') exit 0 ;;
  'api --paginate')
    [[ $3 == 'repos/{owner}/{repo}/issues?state=open&'* && $4 == --jq ]] || exit 64
    jq -r "$5" "$issues"
    # A later page that fails: what came before it is not the whole list.
    [[ -z ${OGM_TEST_GH_DOWN:-} ]] || exit 1 ;;
  'issue comment')
    [[ -z ${OGM_TEST_GH_READONLY:-} ]] || exit 1
    change --argjson n "$3" --arg body "$5" 'map(if .number == $n then .said += [$body] else . end)' ;;
  'issue create')
    [[ -z ${OGM_TEST_GH_READONLY:-} ]] || exit 1
    change --arg title "$4" '. + [{number: (map(.number) | max + 1), title: $title, said: []}]' ;;
  *) exit 64 ;;
esac
GH
chmod +x "$scratch/gh"
export OGM_TEST_ISSUES=$scratch/issues.json
# Near misses: a longer title, a pull request with the same title, and a second copy of one ticket.
cat > "$OGM_TEST_ISSUES" <<'JSON'
[{"number":70,"title":"MVP preview check fails: new-game and more","said":[]},
 {"number":71,"title":"MVP preview check fails: new-game","pull_request":{},"said":[]},
 {"number":77,"title":"MVP preview check fails: new-game","said":[]},
 {"number":78,"title":"MVP preview check fails: new-game","said":[]},
 {"number":79,"title":"MVP preview check fails: voice-webkit","said":[]},
 {"number":80,"title":"MVP preview check fails: blobs","said":[]}]
JSON
# said <number>: how many comments an issue has. titled <item>: how many issues carry exactly its title.
said() { jq --argjson n "$1" '.[] | select(.number == $n) | .said | length' "$OGM_TEST_ISSUES"; }
titled() { jq --arg t "MVP preview check fails: $1" 'map(select(.title == $t and .pull_request == null)) | length' "$OGM_TEST_ISSUES"; }
fake "$scratch/path/curl" '
if [[ ${!#} == https://players.example.test/* ]]; then
  [[ -n ${OGM_TEST_LIVE:-} ]] || exit 22
  printf "{\"sha\":\"%s\"}\n" "$OGM_TEST_LIVE"
  exit 0
fi
served=$OGM_TEST_SERVED
[[ -z ${OGM_TEST_SERVED_FILE:-} || ! -f $OGM_TEST_SERVED_FILE ]] || IFS= read -r served < "$OGM_TEST_SERVED_FILE"
printf "{\"sha\":\"%s\"}\n" "$served"'
export PATH=$scratch/path:$PATH OGM_QA_GM=$scratch/gm OGM_QA_GH=$scratch/gh OGM_QA_ALLOW_PUBLIC=1 OGM_APP_ORIGIN=https://public.example.test

mvp=$repo/ops/bin/ogm-qa-mvp
OGM_TEST_SERVED=$(printf 'b%.0s' {1..40}) "$mvp" "$sha" --repo "$checkout" > "$scratch/superseded.out"
assert_grep 'superseded' "$scratch/superseded.out"
assert_grep 'superseded' "$OGM_QA_ROOT/mvp/${sha:0:12}/skipped.log"
assert_grep 'skip qa-phone-performance: preview superseded' "$OGM_QA_ROOT/mvp/${sha:0:12}/skipped.log"
[[ ! -e $OGM_TEST_CALLS ]] || fail 'a run for a SHA the preview no longer serves should check nothing'

if "$mvp" "$sha" --repo "$checkout" > "$scratch/run.out"; then fail 'failed and unchecked items must not exit 0'; fi
report=$OGM_QA_ROOT/mvp/${sha:0:12}/report.md
for line in '- pass session' '- unchecked catalogue: qa catalogue-check: deployment identity unavailable' '- unchecked blobs' '- fail goblin-cellar' '- pass chat-executor' \
  '- pass chat-editor' '- pass chat-game' '- pass chat-delayed-reply' '- pass chat-finished-task' '- pass chat-new-game' \
  '- unchecked chat-ticket: set OGM_QA_MVP_CHAT_TICKET' '- pass voice-chromium' \
  '- pass voice-webkit' '- fail new-game: qa new-game-e2e: set OGM_INSTANCE_REPO' '- unchecked create-edit-play' \
  '- pass voice-executor' "- unchecked chat-open-task: by hand: ops/bin/ogm-qa-chat-session && gm qa chat-e2e ticket --sha $sha --open-job latest" '- unchecked blobs-online: machine too slow' '- unchecked first-playable' \
  '- unchecked executor-notify: the aiur service is not running' 'unchecked qa-executor-notify:' \
  '- fail post-deploy' 'exit=0 qa-phone-performance' 'exit=1 qa-paid-apis' 'exit=0 qa-app-routes' \
  'exit=0 qa-test-games' 'exit=0 qa-review-creator-e2e'; do
  assert_grep "$line" "$report"
done
assert_grep 'gm qa voice-e2e --browser webkit --origin https://host.tailnet.test:8444 --sha '"$sha" "$OGM_TEST_CALLS"
for chat in "editor --sha $sha --game g_qa" "game --sha $sha --game g_qa" "editor --slow-reply --sha $sha --game g_qa" \
  "ticket --terminal-job latest --sha $sha --game g_qa" "new-game --sha $sha"; do
  assert_grep "gm qa chat-e2e $chat" "$OGM_TEST_CALLS"
done
assert_grep 'chat-session ' "$OGM_TEST_CALLS"
assert_grep "gm qa new-game-e2e --preflight --sha $sha" "$OGM_TEST_CALLS"
assert_grep "gm qa voice-e2e --target executor --origin https://host.tailnet.test:8444 --sha $sha" "$OGM_TEST_CALLS"
assert_grep 'health-sessions ' "$OGM_TEST_CALLS"
assert_eq 'online ' "$(grep '^online' "$OGM_TEST_CALLS")" 'the online match runs once, never with --public'
assert_grep '- pass session: renewed <account>' "$report"
assert_grep 'health --repo '"$checkout"' --game goblin-cellar' "$OGM_TEST_CALLS"
# Nobody can read which version players have: cover all paths and say so.
assert_grep 'post-deploy: deployment hook exit 1 (all paths, the live version is unreadable)' "$report"
assert_grep "hook $(git hash-object -t tree /dev/null) $sha --preview --repo $checkout" "$OGM_TEST_CALLS"
assert_eq 1 "$(wc -l < "$OGM_QA_ATTENTION" | tr -d ' ')" 'one inbox line per deploy'
assert_grep "MVP preview ${sha:0:12}: session pass, catalogue unchecked, blobs unchecked, goblin-cellar fail" "$OGM_QA_ATTENTION"
assert_grep 'post-deploy fail' "$OGM_QA_ATTENTION"
assert_grep 'hook ' <(grep -E '^(gm |health |hook )' "$OGM_TEST_CALLS" | tail -n 1)

# A failure comments on its open issue, or files one when none is open. A pass comments on an open issue only, and
# an unchecked item says nothing.
assert_grep 'gh issue create --title MVP preview check fails: goblin-cellar --label needs-triage --label agent:parked' \
  "$OGM_TEST_CALLS"
assert_grep 'gh issue comment 77' "$OGM_TEST_CALLS"
assert_not_grep 'gh issue create --title MVP preview check fails: new-game' "$OGM_TEST_CALLS"
assert_eq '1 0 0 1 0' "$(said 77) $(said 70) $(said 78) $(said 79) $(said 80)" 'comments go to the oldest issue with exactly that title'
assert_grep "gh issue comment 79 --body Preview \`$sha\` passed \`voice-webkit\`" "$OGM_TEST_CALLS"
assert_not_grep 'gh issue close' "$OGM_TEST_CALLS"
assert_eq '1 0' "$(titled goblin-cellar) $(titled session)" 'a failure files one issue; a pass files none'
if grep '^gh issue' "$OGM_TEST_CALLS" | grep -q 'host.tailnet.test'; then fail 'the host name reached a public issue'; fi
assert_grep '<preview>/api/v1/me;  frame wss://<host>:8443/x;  dns <host>' "$report"

calls=$(wc -l < "$OGM_TEST_CALLS")
"$mvp" "$sha" --repo "$checkout" > "$scratch/again.out"
assert_grep 'already reported' "$scratch/again.out"
assert_eq "$calls" "$(wc -l < "$OGM_TEST_CALLS")" 'one report per SHA'

# Every-deploy checks are repeated; paths that did not change since the version players have are skipped, by name.
export OGM_TEST_LIVE=$sha
git -C "$checkout" -c user.name=Tester -c user.email=test@example.test commit -qm second --allow-empty
second=$(git -C "$checkout" rev-parse HEAD)
OGM_TEST_SERVED=$second "$mvp" "$second" --repo "$checkout" --have "$sha" > /dev/null || :
assert_grep "hook $sha $second --preview --repo $checkout" "$OGM_TEST_CALLS"
second_report=$OGM_QA_ROOT/mvp/${second:0:12}/report.md
for line in 'exit=0 qa-phone-performance' 'exit=1 qa-paid-apis' 'exit=0 qa-app-routes' 'exit=0 qa-test-games' \
  'skip qa-review-creator-e2e' '* qa-review-creator-e2e: no matching changes' "(changes since the live ${sha:0:12})"; do
  assert_grep "$line" "$second_report"
done
assert_not_grep '- skip' "$second_report"
# The same checks fail again: still one issue each, with one more comment.
assert_eq '2 1' "$(said 77) $(titled goblin-cellar)" 'a second failing run comments on the open issue'
assert_eq 1 "$(jq '.[] | select(.title == "MVP preview check fails: goblin-cellar") | .said | length' "$OGM_TEST_ISSUES")" \
  'the second failure comments on the issue the first one filed'
assert_grep '; 1 checks skipped, listed in the report; report ' "$OGM_QA_ATTENTION"

# Players have A. Preview B changes a path and its hook completes; preview C changes nothing more. C still gets B's checks.
printf 'changed\n' >> "$checkout/services/api/src/review-rounds/route.ts"
git -C "$checkout" -c user.name=Tester -c user.email=test@example.test commit -qam third
changed=$(git -C "$checkout" rev-parse HEAD)
git -C "$checkout" -c user.name=Tester -c user.email=test@example.test commit -qm fourth --allow-empty
fourth=$(git -C "$checkout" rev-parse HEAD)
OGM_TEST_SERVED=$changed "$mvp" "$changed" --repo "$checkout" --have "$second" > /dev/null || :
assert_grep 'complete qa-preview-hook' "$OGM_QA_ROOT/mvp/${changed:0:12}/report.md"
OGM_TEST_SERVED=$fourth "$mvp" "$fourth" --repo "$checkout" --have "$changed" > /dev/null || :
assert_grep "hook $sha $fourth --preview --repo $checkout" "$OGM_TEST_CALLS"
fourth_report=$OGM_QA_ROOT/mvp/${fourth:0:12}/report.md
assert_grep 'exit=0 qa-review-creator-e2e' "$fourth_report"

# The app went out with B while the API players use is still A: the older one counts.
mkdir -p "$OGM_RAILWAY_STATE"
printf '%s\n' "$sha" > "$OGM_RAILWAY_STATE/deployed"
rm -- "$fourth_report"
: > "$OGM_TEST_CALLS"
OGM_TEST_LIVE=$changed OGM_TEST_SERVED=$fourth "$mvp" "$fourth" --repo "$checkout" > /dev/null || :
assert_grep "hook $sha $fourth --preview" "$OGM_TEST_CALLS"
# A live version that this checkout does not know covers all paths.
rm -- "$fourth_report" "$OGM_RAILWAY_STATE/deployed"
OGM_TEST_LIVE=$(printf 'a%.0s' {1..40}) OGM_TEST_SERVED=$fourth "$mvp" "$fourth" --repo "$checkout" > /dev/null || :
assert_grep "hook $(git hash-object -t tree /dev/null) $fourth --preview" "$OGM_TEST_CALLS"

# A replacement during the hook invalidates the receipt. The existing MVP checks have already run.
git -C "$checkout" -c user.name=Tester -c user.email=test@example.test commit -qm fifth --allow-empty
fifth=$(git -C "$checkout" rev-parse HEAD)
git -C "$checkout" -c user.name=Tester -c user.email=test@example.test commit -qm sixth --allow-empty
sixth=$(git -C "$checkout" rev-parse HEAD)
OGM_TEST_SERVED=$fifth OGM_TEST_SERVED_FILE=$scratch/served OGM_TEST_CHANGE_DURING_HOOK=$sixth \
  "$mvp" "$fifth" --repo "$checkout" --have "$fourth" > /dev/null || :
assert_grep '- unchecked post-deploy: preview changed during the deployment hook' "$OGM_QA_ROOT/mvp/${fifth:0:12}/report.md"
assert_grep '- unchecked catalogue: qa catalogue-check: deployment identity unavailable' "$OGM_QA_ROOT/mvp/${fifth:0:12}/report.md"

# A replacement before the hook still records named skips, even when an earlier receipt exists on disk.
fifth_report=$OGM_QA_ROOT/mvp/${fifth:0:12}/report.md
rm -- "$fifth_report" "$scratch/served"
OGM_TEST_SERVED=$fifth OGM_TEST_SERVED_FILE=$scratch/served OGM_TEST_CHANGE_DURING_MVP=$sixth \
  "$mvp" "$fifth" --repo "$checkout" --have "$fourth" > /dev/null || :
assert_grep 'skip qa-test-games: preview changed before the deployment hook' "$fifth_report"
assert_not_grep 'complete qa-preview-hook' "$fifth_report"

# A zero exit without the completion receipt is a failure, never a pass.
OGM_TEST_SERVED=$sixth OGM_TEST_OMIT_RECEIPT=1 "$mvp" "$sixth" --repo "$checkout" --have "$fifth" > /dev/null || :
sixth_report=$OGM_QA_ROOT/mvp/${sixth:0:12}/report.md
assert_grep '- fail post-deploy: deployment hook exit 0' "$sixth_report"
assert_grep 'skip qa-rooms-e2e: deployment hook did not report a result' "$sixth_report"

# With normal service deployments enabled, the service hook is the owner and the preview reports the deliberate skip.
# Manual replay of a previously checked SHA must not display its previous hook receipt.
rm -- "$sixth_report"
hook_calls=$(grep -c '^hook ' "$OGM_TEST_CALLS")
OGM_PREVIEW_ONLY=0 OGM_TEST_SERVED=$sixth "$mvp" "$sixth" --repo "$checkout" --have "$fifth" > /dev/null || :
assert_eq "$hook_calls" "$(grep -c '^hook ' "$OGM_TEST_CALLS")" 'normal deploys must not repeat the service hook'
assert_grep '- skipped post-deploy: service deployment hook owns these checks' "$OGM_QA_ROOT/mvp/${sixth:0:12}/report.md"
assert_grep 'skip qa-phone-performance: service deployment hook owns these checks' "$sixth_report"
assert_not_grep 'exit=0 qa-phone-performance' "$sixth_report"
# A preview that serves nothing is a failed deploy, reported and filed, not a superseded one.
other=$(printf 'c%.0s' {1..40})
: > "$OGM_TEST_CALLS"
if OGM_TEST_SERVED= "$mvp" "$other" --repo "$checkout" > "$scratch/down.out"; then fail 'an unreachable preview must fail'; fi
assert_grep '- fail preview: the preview did not serve /ogm-build.json' "$OGM_QA_ROOT/mvp/${other:0:12}/report.md"
assert_grep 'skip qa-test-games: preview unavailable' "$OGM_QA_ROOT/mvp/${other:0:12}/report.md"
assert_grep 'gh issue create --title MVP preview check fails: preview' "$OGM_TEST_CALLS"
assert_not_grep 'session' "$OGM_TEST_CALLS"

# A failed issue lookup files nothing rather than a duplicate.
third=$(printf 'd%.0s' {1..40})
: > "$OGM_TEST_CALLS"
OGM_PREVIEW_ONLY=0 OGM_TEST_GH_DOWN=1 OGM_TEST_SERVED=$third "$mvp" "$third" --repo "$checkout" > /dev/null 2> "$scratch/gh-down.err" || :
assert_not_grep 'gh issue create' "$OGM_TEST_CALLS"
assert_not_grep 'gh issue comment' "$OGM_TEST_CALLS"
lost='Results on no issue: goblin-cellar fail (could not look up the issue), new-game fail (could not look up the issue)'
for file in "$scratch/gh-down.err" "$OGM_QA_ROOT/mvp/${third:0:12}/report.md" "$OGM_QA_ATTENTION"; do assert_grep "$lost" "$file"; done
# A refused comment is named too, and is no reason to file a new issue.
rm -- "$OGM_QA_ROOT/mvp/${third:0:12}/report.md"
: > "$OGM_TEST_CALLS"
OGM_PREVIEW_ONLY=0 OGM_TEST_GH_READONLY=1 OGM_TEST_SERVED=$third "$mvp" "$third" --repo "$checkout" > /dev/null 2>&1 || :
assert_grep 'new-game fail (could not comment on #77)' "$OGM_QA_ROOT/mvp/${third:0:12}/report.md"
assert_not_grep 'gh issue create' "$OGM_TEST_CALLS"

# A disabled answerer must be reported as unchecked without filing a reply failure.
fourth=$(printf 'e%.0s' {1..40})
: > "$OGM_TEST_CALLS"
rm -f "$OGM_ENV_DIR/qa-chat.env"
OGM_PREVIEW_ONLY=0 OGM_TEST_CHAT_DISABLED=1 OGM_TEST_SERVED=$fourth "$mvp" "$fourth" --repo "$checkout" > /dev/null || :
assert_grep '- unchecked chat-editor: qa chat-e2e: unchecked: conversation unavailable' "$OGM_QA_ROOT/mvp/${fourth:0:12}/report.md"
assert_not_grep 'MVP preview check fails: chat-editor' "$OGM_TEST_CALLS"

# A retained private config cannot authorize a chat send if session refresh fails.
fifth=$(printf 'f%.0s' {1..40})
: > "$OGM_TEST_CALLS"
OGM_PREVIEW_ONLY=0 OGM_TEST_CHAT_SETUP_DOWN=1 OGM_TEST_SERVED=$fifth "$mvp" "$fifth" --repo "$checkout" > /dev/null || :
assert_grep '- fail chat-editor: cannot refresh chat session' "$OGM_QA_ROOT/mvp/${fifth:0:12}/report.md"
assert_not_grep 'gm qa chat-e2e' "$OGM_TEST_CALLS"
printf 'qa-mvp: ok\n'
