#!/usr/bin/env bash
# Derive mode-0600 chat QA configuration from the dedicated QA Review session, without printing or renewing it.
set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export OGM_ENV_DIR=$scratch/env
unset OGM_QA_APP_ORIGIN OGM_QA_ALLOW_PUBLIC
mkdir -p "$OGM_ENV_DIR"
session=$repo/ops/bin/ogm-qa-chat-session
cat > "$OGM_ENV_DIR/api.env" <<'ENV'
OGM_APP_ORIGIN=https://app.example.test
OGM_DATA_DIR=~/data
OGM_INSTANCE_REPO=example/games
OGM_INTERNAL_TOKEN=INTERNAL-SECRET
ENV
cat > "$OGM_ENV_DIR/web.env" <<'ENV'
OGM_WEB_PREVIEW_ORIGIN=https://preview.example.test:8444
OGM_PUBLIC_APP_ORIGIN=https://app.example.test
ENV
qa_env=$OGM_ENV_DIR/qa.env
chat_env=$OGM_ENV_DIR/qa-chat.env
write_session() {
  cat > "$qa_env" <<ENV
OGM_QA_EMAIL=$1
OGM_QA_GAME_ID=g_qa
OGM_QA_SESSION_COOKIE_NAME=__Secure-better-auth.session_token
OGM_QA_SESSION_COOKIE=$2
OGM_QA_SESSION_EXPIRES=$3
ENV
}
future=2099-01-01T00:00:00.000Z
write_session qa-health-maker@app.example.test OLD-COOKIE "$future"
"$session" > "$scratch/log" 2>&1
assert_eq 600 "$(stat -c %a "$chat_env")" 'chat session is private'
assert_grep 'OGM_QA_CHAT_ORIGIN=https://preview.example.test:8444' "$chat_env"
assert_grep "OGM_QA_CHAT_DB=$HOME/data/ogm.sqlite3" "$chat_env"
assert_grep 'OGM_QA_CHAT_REPOS=example/games' "$chat_env"
assert_grep 'OGM_QA_EMAIL=qa-health-maker@app.example.test' "$chat_env"
assert_grep 'OGM_QA_GAME_ID=g_qa' "$chat_env"
assert_grep 'OGM_QA_SESSION_COOKIE_NAME=__Secure-better-auth.session_token' "$chat_env"
assert_grep 'OGM_QA_SESSION_COOKIE=OLD-COOKIE' "$chat_env"
assert_grep "OGM_QA_SESSION_EXPIRES=$future" "$chat_env"
assert_not_grep 'INTERNAL-SECRET' "$chat_env"
assert_not_grep 'OLD-COOKIE' "$scratch/log"

# A chat check uses the renewed session, not credentials copied on an earlier deploy.
write_session qa-health-maker@app.example.test NEW-COOKIE "$future"
chmod 644 "$chat_env"
cp "$qa_env" "$scratch/before"
"$session" > "$scratch/log" 2>&1
cmp "$scratch/before" "$qa_env"
assert_eq 600 "$(stat -c %a "$chat_env")" 'replacement is private'
assert_grep 'OGM_QA_SESSION_COOKIE=NEW-COOKIE' "$chat_env"
assert_not_grep 'OLD-COOKIE' "$chat_env"
assert_not_grep 'NEW-COOKIE' "$scratch/log"
assert_not_grep 'INTERNAL-SECRET' "$scratch/log"

cp "$chat_env" "$scratch/previous-chat"
write_session owner@app.example.test OWNER-COOKIE "$future"
if "$session" > "$scratch/log" 2>&1; then fail 'non-QA owner session was accepted'; fi
assert_grep 'renew the fixed QA maker session' "$scratch/log"
assert_not_grep 'OWNER-COOKIE' "$scratch/log"
cmp "$scratch/previous-chat" "$chat_env"
write_session qa-health-maker@app.example.test STALE-COOKIE 2000-01-01T00:00:00.000Z
if "$session" > "$scratch/log" 2>&1; then fail 'expired session was accepted'; fi
assert_not_grep 'STALE-COOKIE' "$scratch/log"
cmp "$scratch/previous-chat" "$chat_env"

write_session qa-health-maker@app.example.test NEW-COOKIE "$future"
if OGM_QA_APP_ORIGIN=https://app.example.test OGM_QA_ALLOW_PUBLIC=1 "$session" > "$scratch/log" 2>&1; then
  fail 'public preview override was accepted'
fi
if OGM_QA_APP_ORIGIN=https://app.example.test:8444 "$session" > "$scratch/log" 2>&1; then
  fail 'public host on a different port was accepted'
fi
cmp "$scratch/previous-chat" "$chat_env"
printf 'qa-chat-session: ok\n'
