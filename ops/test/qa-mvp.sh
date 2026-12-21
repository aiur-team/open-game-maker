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
sha=$(printf 'a%.0s' {1..40})
export OGM_QA_ROOT=$scratch/state OGM_ENV_DIR=$scratch/env OGM_QA_MVP_BIN=$scratch/bin OGM_TEST_CALLS=$scratch/calls
export OGM_TEST_SERVED=$sha OGM_QA_ATTENTION=$scratch/inbox
mkdir -p "$OGM_QA_MVP_BIN" "$OGM_ENV_DIR" "$scratch/path"
printf 'OGM_QA_GAME_ID=g_qa\nOGM_QA_SESSION_COOKIE=secret\n' > "$OGM_ENV_DIR/qa.env"

fake() {
  printf '#!/usr/bin/env bash\n%s\n' "$2" > "$1"
  chmod +x "$1"
}
fake "$OGM_QA_MVP_BIN/ogm-qa-origin" 'printf "https://host.tailnet.test:8444\n"'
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
fake "$scratch/gm" '
printf "gm %s\n" "$*" >> "$OGM_TEST_CALLS"
if [[ $* == *chat-e2e* ]]; then
  [[ -f $OGM_ENV_DIR/qa-chat.env ]] || exit 1
  if [[ $* == *"chat-e2e editor"* && -n ${OGM_TEST_CHAT_DISABLED:-} ]]; then
    printf "qa chat-e2e: unchecked: conversation unavailable\n"; exit 3
  fi
fi
[[ $* == *new-game-e2e* ]] && { printf "qa new-game-e2e: set OGM_INSTANCE_REPO in api.env\n"; exit 1; }
[[ $* == *catalogue-check* ]] && { printf "qa catalogue-check: deployment identity unavailable\n"; exit 3; }
exit 0'
fake "$scratch/gh" '
printf "gh %s\n" "$*" >> "$OGM_TEST_CALLS"
[[ "$1 $2" == "issue list" && $* == *new-game* ]] && printf "77\n"
[[ "$1 $2" == "issue list" && -n ${OGM_TEST_GH_DOWN:-} ]] && exit 1
exit 0'
fake "$scratch/path/curl" 'printf "{\"sha\":\"%s\"}\n" "$OGM_TEST_SERVED"'
export PATH=$scratch/path:$PATH OGM_QA_GM=$scratch/gm OGM_QA_GH=$scratch/gh

mvp=$repo/ops/bin/ogm-qa-mvp
OGM_TEST_SERVED=$(printf 'b%.0s' {1..40}) "$mvp" "$sha" --repo "$repo" > "$scratch/superseded.out"
assert_grep 'superseded' "$scratch/superseded.out"
[[ ! -e $OGM_TEST_CALLS ]] || fail 'a run for a SHA the preview no longer serves should check nothing'

if "$mvp" "$sha" --repo "$repo" > "$scratch/run.out"; then fail 'failed and unchecked items must not exit 0'; fi
report=$OGM_QA_ROOT/mvp/${sha:0:12}/report.md
for line in '- pass session' '- unchecked catalogue: qa catalogue-check: deployment identity unavailable' '- unchecked blobs' '- fail goblin-cellar' '- pass chat-executor' \
  '- pass chat-editor' '- unchecked chat-ticket: set OGM_QA_MVP_CHAT_TICKET' '- pass voice-chromium' \
  '- pass voice-webkit' '- fail new-game: qa new-game-e2e: set OGM_INSTANCE_REPO' '- unchecked create-edit-play' \
  '- pass voice-executor' '- unchecked chat-delayed-reply' '- unchecked blobs-online' '- unchecked first-playable'; do
  assert_grep "$line" "$report"
done
assert_grep 'gm qa voice-e2e --browser webkit --origin https://host.tailnet.test:8444 --sha '"$sha" "$OGM_TEST_CALLS"
assert_grep "gm qa chat-e2e editor --sha $sha --game g_qa" "$OGM_TEST_CALLS"
assert_grep 'chat-session ' "$OGM_TEST_CALLS"
assert_grep "gm qa new-game-e2e --preflight --sha $sha" "$OGM_TEST_CALLS"
assert_grep "gm qa voice-e2e --target executor --origin https://host.tailnet.test:8444 --sha $sha" "$OGM_TEST_CALLS"
assert_grep 'health-sessions ' "$OGM_TEST_CALLS"
assert_grep '- pass session: renewed <account>' "$report"
assert_grep 'health --repo '"$repo"' --game goblin-cellar' "$OGM_TEST_CALLS"
assert_eq 1 "$(wc -l < "$OGM_QA_ATTENTION" | tr -d ' ')" 'one inbox line per deploy'
assert_grep "MVP preview ${sha:0:12}: session pass, catalogue unchecked, blobs unchecked, goblin-cellar fail" "$OGM_QA_ATTENTION"

# Failures file or update their issue; passes and unchecked items do not.
assert_grep 'gh issue create --title MVP preview check fails: goblin-cellar --label needs-triage --label agent:parked' \
  "$OGM_TEST_CALLS"
assert_grep 'gh issue comment 77' "$OGM_TEST_CALLS"
assert_not_grep 'gh issue create --title MVP preview check fails: new-game' "$OGM_TEST_CALLS"
assert_eq 2 "$(grep -c '^gh issue list' "$OGM_TEST_CALLS")" 'only failures look for an issue'
if grep '^gh issue' "$OGM_TEST_CALLS" | grep -q 'host.tailnet.test'; then fail 'the host name reached a public issue'; fi
assert_grep '<preview>/api/v1/me;  frame wss://<host>:8443/x;  dns <host>' "$report"

calls=$(wc -l < "$OGM_TEST_CALLS")
"$mvp" "$sha" --repo "$repo" > "$scratch/again.out"
assert_grep 'already reported' "$scratch/again.out"
assert_eq "$calls" "$(wc -l < "$OGM_TEST_CALLS")" 'one report per SHA'
# A preview that serves nothing is a failed deploy, reported and filed, not a superseded one.
other=$(printf 'c%.0s' {1..40})
: > "$OGM_TEST_CALLS"
if OGM_TEST_SERVED= "$mvp" "$other" --repo "$repo" > "$scratch/down.out"; then fail 'an unreachable preview must fail'; fi
assert_grep '- fail preview: the preview did not serve /ogm-build.json' "$OGM_QA_ROOT/mvp/${other:0:12}/report.md"
assert_grep 'gh issue create --title MVP preview check fails: preview' "$OGM_TEST_CALLS"
assert_not_grep 'session' "$OGM_TEST_CALLS"

# A failed issue lookup files nothing rather than a duplicate.
third=$(printf 'd%.0s' {1..40})
: > "$OGM_TEST_CALLS"
OGM_TEST_GH_DOWN=1 OGM_TEST_SERVED=$third "$mvp" "$third" --repo "$repo" > /dev/null 2> "$scratch/gh-down.err" || :
assert_not_grep 'gh issue create' "$OGM_TEST_CALLS"
assert_grep 'could not look up the issue for goblin-cellar' "$scratch/gh-down.err"

# A disabled answerer must be reported as unchecked without filing a reply failure.
fourth=$(printf 'e%.0s' {1..40})
: > "$OGM_TEST_CALLS"
rm -f "$OGM_ENV_DIR/qa-chat.env"
OGM_TEST_CHAT_DISABLED=1 OGM_TEST_SERVED=$fourth "$mvp" "$fourth" --repo "$repo" > /dev/null || :
assert_grep '- unchecked chat-editor: qa chat-e2e: unchecked: conversation unavailable' "$OGM_QA_ROOT/mvp/${fourth:0:12}/report.md"
assert_not_grep 'MVP preview check fails: chat-editor' "$OGM_TEST_CALLS"

# A retained private config cannot authorize a chat send if session refresh fails.
fifth=$(printf 'f%.0s' {1..40})
: > "$OGM_TEST_CALLS"
OGM_TEST_CHAT_SETUP_DOWN=1 OGM_TEST_SERVED=$fifth "$mvp" "$fifth" --repo "$repo" > /dev/null || :
assert_grep '- fail chat-editor: cannot refresh chat session' "$OGM_QA_ROOT/mvp/${fifth:0:12}/report.md"
assert_not_grep 'gm qa chat-e2e' "$OGM_TEST_CALLS"
printf 'qa-mvp: ok\n'
