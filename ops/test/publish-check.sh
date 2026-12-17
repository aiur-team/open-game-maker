#!/usr/bin/env bash
set -Eeuo pipefail
trap 'rc=$?; printf "publish-check failed at line %s (exit %s): %s\n" "$LINENO" "$rc" "$BASH_COMMAND" >&2' ERR
export TMPDIR="${TMPDIR:-/tmp}"
root=$(git -C "$(dirname "$0")/../.." rev-parse --show-toplevel)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/publish-check.XXXXXX")
export TMPDIR="$tmp"
trap 'python3 -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$tmp"' EXIT
reject_match() { if grep -q -- "$1" "$2"; then echo "unexpected match: $1" >&2; return 1; fi; }
executor=$tmp/executor
repo=$tmp/repo
mkdir -p "$executor" "$tmp/bin" "$tmp/home/.config/ogm/env" "$tmp/home/ogm-stack/packages/gm-cli" "$tmp/data"
cp "$root"/ops/test/fixtures/affected-games/*.sh "$executor/"
patch --batch --fuzz=0 -p0 -d "$executor" < "$root/ops/patches/og-affected-games.patch" > /dev/null
patch --batch --fuzz=0 -p0 -d "$executor" < "$root/ops/patches/og-publish-check.patch" > /dev/null
cp "$root/ops/patches/og-affected-games.ts" "$executor/"
cp "$root/ops/patches/og-release-check.sh" "$executor/"
python3 - "$executor/og-local-ci.sh" <<'PY'
from pathlib import Path
import sys
p = Path(sys.argv[1])
p.write_text(p.read_text().replace('/tmp/og-ci-', '${TMPDIR:-/tmp}/og-ci-'))
PY
python3 - "$executor/og-batch.sh" <<'PY'
from pathlib import Path
import sys
p = Path(sys.argv[1])
text = p.read_text().replace('U=https://github.com/its-everdred/Open-Games', 'U="$OG_TEST_REMOTE"')
text = text.replace('rm -rf "$T" /tmp/og-ci-"$ID"-*', 'python3 -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$T"')
text = text.replace('/tmp/og-batch-', '${TMPDIR:-/tmp}/og-batch-').replace('/tmp/og-ci-', '${TMPDIR:-/tmp}/og-ci-')
p.write_text(text)
PY
python3 - "$executor/og-merge.sh" <<'PY'
from pathlib import Path
import sys
p = Path(sys.argv[1])
p.write_text(p.read_text().replace('U=https://github.com/its-everdred/Open-Games', 'U="$OG_TEST_REMOTE"'))
PY
ln -s "$root/packages/gm-cli/dist" "$tmp/home/ogm-stack/packages/gm-cli/dist"
ln -s "$root/packages/gm-cli/node_modules" "$tmp/home/ogm-stack/packages/gm-cli/node_modules"
printf 'OGM_BLOB_ROOT=%s\n' "$tmp/blobs" > "$tmp/home/.config/ogm/env/games.env"
printf 'OGM_INSTANCE_REPO=its-everdred/open-games\n' > "$tmp/home/.config/ogm/env/api.env"
printf 'OGM_DATA_DIR=%s\n' "$tmp/data" > "$tmp/home/.config/ogm/env/ogm-commit.env"
printf '' > "$tmp/data/blocklist.txt"
python3 - "$tmp/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
with sqlite3.connect(sys.argv[1]) as db:
    db.execute("CREATE TABLE games (id TEXT, slug TEXT, github_path TEXT, github_owner TEXT, github_repo TEXT, repo_visibility TEXT, visibility TEXT DEFAULT 'private')")
    db.execute('CREATE TABLE user (name TEXT, email TEXT)')
    db.execute('CREATE TABLE allowed_users (email TEXT PRIMARY KEY, added_by TEXT NOT NULL)')
    db.execute('CREATE TABLE qa_users (email TEXT PRIMARY KEY REFERENCES allowed_users(email))')
    db.execute("INSERT INTO games VALUES ('g_alpha', 'alpha', 'games/alpha', NULL, NULL, 'private', 'private')")
    db.execute("INSERT INTO games VALUES ('g_beta', 'beta', 'games/beta', NULL, NULL, 'private', 'private')")
    db.execute("INSERT INTO games VALUES ('g_gamma', 'gamma', 'games/gamma', NULL, NULL, 'private', 'private')")
    db.execute("INSERT INTO games VALUES ('g_blobs', 'blobs', 'games/blobs', NULL, NULL, 'private', 'private')")
PY
cat > "$tmp/bin/pnpm" <<'SH'
#!/usr/bin/env bash
printf 'pnpm %s\n' "$*" >> "$CALLS"
if [ "$1" = install ] && [ -n "${FAIL_PREFIX_INSTALL:-}" ] && [[ "$PWD" == *-check ]]; then
  if [ "$FAIL_PREFIX_INSTALL" = killed ]; then exit 137; fi
  if [ "$FAIL_PREFIX_INSTALL" = host ]; then echo ENOSPC >&2; else echo ERR_PNPM_OUTDATED_LOCKFILE >&2; fi
  exit 1
fi
if [ "$1" = install ] && [ -n "${ATTACK_HEAD:-}" ]; then git -C "$PWD" update-ref HEAD "$ATTACK_HEAD"; fi
if [ "$1" = install ] && [ -n "${ADVANCE_MAIN_TO:-}" ]; then git --git-dir "$OG_TEST_REMOTE" update-ref refs/heads/main "$ADVANCE_MAIN_TO"; fi
if [ -n "${ATTACK_TEST_HEAD:-}" ] && [[ "$*" == *' run test' ]]; then git -C "$PWD" update-ref HEAD "$ATTACK_TEST_HEAD"; fi
if [ "${FAIL_PREFIX_TEST:-0}" = 1 ] && [[ "$*" == *'./games/alpha'*' run test' ]]; then exit 1; fi
SH
REAL_GIT=$(command -v git)
export REAL_GIT
cat > "$tmp/bin/git" <<'SH'
#!/usr/bin/env bash
if [ -n "${DRIFT_MAIN:-}" ] && [[ " $* " == *' ls-remote '* ]]; then
  printf '%s\trefs/heads/main\n' "$DRIFT_MAIN"
  exit 0
fi
exec "${REAL_GIT:-/usr/bin/git}" "$@"
SH
REAL_SORT=$(command -v sort)
export REAL_SORT
cat > "$tmp/bin/sort" <<'SH'
#!/usr/bin/env bash
if [ "${FAIL_SORT:-0}" = 1 ] && [ "$#" = 1 ] && [ "$1" = -u ]; then exit 1; fi
exec "$REAL_SORT" "$@"
SH
cat > "$tmp/bin/gh" <<'SH'
#!/usr/bin/env bash
printf 'gh %s\n' "$*" >> "$CALLS"
case "$1 $2" in
  'api --hostname')
    [ "$3" = github.com ] && [ "$4" = repos/its-everdred/open-games ] || exit 1
    [ "${VISIBILITY_FAIL:-0}" = 0 ] || exit 1
    if [ -n "${VISIBILITY_COUNT:-}" ]; then
      count=$(cat "$VISIBILITY_COUNT" 2>/dev/null || echo 0); count=$((count + 1)); echo "$count" > "$VISIBILITY_COUNT"
      if [ "$count" -ge "${VISIBILITY_FLIP_AT:-2}" ]; then VISIBILITY=public; fi
    fi
    if [ "${DROP_SELECTION:-0}" = 1 ]; then
      for file in "$TMPDIR"/og-batch-delete.*/pr-"${DROP_SELECTION_PR:-101}".selection; do rm -f -- "$file"; done
    fi
    if [ "${BLOCK_PREFIX_LOG:-0}" = 1 ]; then
      for dir in "$TMPDIR"/og-batch-cancelled-log.*; do mkdir -p "$dir/prefix-ci-307.log"; done
    fi
    if [ "${BLOCK_INSTALL_LOG:-0}" = 1 ]; then mkdir -p "$TMPDIR/og-ci-cancelled-install-log-prefix-307-install.log"; fi
    case "${VISIBILITY:-private}" in
      private) echo '{"private":true}' ;;
      public) echo '{"private":false,"visibility":"public"}' ;;
      null) echo '{"private":true,"visibility":null}' ;;
      invalid) echo '{}' ;;
    esac ;;
  'pr view')
    head=${CURRENT_HEAD:-${TESTED_HEAD:-}}
    if [ -z "$head" ] && [ -n "${OG_TEST_REMOTE:-}" ]; then head=$(git --git-dir "$OG_TEST_REMOTE" rev-parse "refs/pull/$3/head"); fi
    if [[ "$*" == *'--json state,headRefOid'* ]]; then printf '%s\t%s\n' "${PR_STATE:-OPEN}" "$head"
    elif [[ "$*" == *'--json state,headRefName,headRefOid'* ]]; then printf '%s\taiur/88\t%s\n' "${PR_STATE:-OPEN}" "$head"
    else echo "$head"; fi ;;
  'pr merge')
    [ "${FAIL_MERGE_PR:-}" != "$3" ] || exit 1
    [ "${FAKE_MERGE_SUCCESS:-0}" = 1 ] || exit 1
    if [ -n "${FAKE_MERGE_WORKTREE:-}" ]; then
      git -C "$FAKE_MERGE_WORKTREE" push -q "$OG_TEST_REMOTE" HEAD:refs/heads/main
    else
      git --git-dir "$OG_TEST_REMOTE" update-ref refs/heads/main "$FAKE_MERGE_HEAD"
    fi ;;
  'issue view') echo "${HELD:-false}" ;;
esac
SH
cat > "$executor/og-rework.sh" <<'SH'
#!/usr/bin/env bash
printf 'rework %s %s\n' "$1" "$2" >> "$CALLS"
exit "${REWORK_STATUS:-0}"
SH
chmod +x "$tmp/bin/"* "$executor/"*.sh
cat > "$executor/og-publish.sh" <<'SH'
#!/usr/bin/env bash
printf 'publish %s\n' "$1" >> "$CALLS"
printf 'exit=0 og-publish %s\n' "$1"
SH
chmod +x "$executor/og-publish.sh"
export HOME="$tmp/home" PATH="$tmp/bin:$PATH" CALLS="$tmp/calls" OGM_DATA_DIR="$tmp/data"
export GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid
export GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid
[ "$(GH_HOST=enterprise.invalid "$executor/og-release-check.sh" --visibility)" = private ]
[ "$(VISIBILITY=null "$executor/og-release-check.sh" --visibility)" = public ]
if VISIBILITY=invalid "$executor/og-release-check.sh" --visibility > /dev/null; then exit 1; fi
if "$executor/og-release-check.sh" --selection "$tmp/missing-selection" > /dev/null 2>&1; then exit 1; fi
if printf '0\n../bad\n' | "$executor/og-release-check.sh" --selection - > /dev/null; then exit 1; fi

# The actual CLI's legacy rights refusal stops the preflight instead of passing as a warning.
legacy_repo="$tmp/legacy-repo"
mkdir -p "$legacy_repo/games/blobs/assets"
printf '{"scripts":{"build":"build","test":"test"}}\n' > "$legacy_repo/games/blobs/package.json"
printf '{"version":1,"family":"any","pov":"iso","assets":[]}\n' > "$legacy_repo/games/blobs/assets.lock.json"
dd if=/dev/zero of="$legacy_repo/games/blobs/assets/mock.png" bs=1024 count=33 status=none
git -C "$legacy_repo" init -q -b main
git -C "$legacy_repo" remote add origin https://github.com/its-everdred/open-games.git
git -C "$legacy_repo" add -A
git -C "$legacy_repo" commit -qm legacy
legacy_sha=$(git -C "$legacy_repo" rev-parse HEAD)
legacy_rc=0
"$executor/og-release-check.sh" "$legacy_repo" "$legacy_sha" private blobs > "$tmp/legacy.log" || legacy_rc=$?
[ "$legacy_rc" = 1 ]
grep -Fq 'asset bytes are not in assets.lock.json' "$tmp/legacy.log"

mkdir -p "$repo/games/alpha/docs" "$repo/games/beta"
printf '{}\n' > "$repo/package.json"
printf '{"scripts":{"build":"build","test":"test"}}\n' > "$repo/games/alpha/package.json"
printf '{"scripts":{"build":"build","test":"test"}}\n' > "$repo/games/beta/package.json"
printf '{"version":1,"family":"any","pov":"iso","assets":[]}\n' > "$repo/games/alpha/assets.lock.json"
printf '{"version":1,"family":"any","pov":"iso","assets":[]}\n' > "$repo/games/beta/assets.lock.json"
git -C "$repo" init -q -b main
git -C "$repo" remote add origin https://github.com/its-everdred/open-games.git
git -C "$repo" add -A
git -C "$repo" commit -qm base
base=$(git -C "$repo" rev-parse HEAD)
printf 'safe\n' > "$repo/games/alpha/docs/change.md"
git -C "$repo" add -A
git -C "$repo" commit -qm clean
clean=$(git -C "$repo" rev-parse HEAD)
OG_CI_TREE="$repo" OG_CI_BASE="$base" "$executor/og-local-ci.sh" clean > "$tmp/clean.log" 2>&1
grep -q '== alpha release gate' "$tmp/clean.log"
reject_match '== beta release gate' "$tmp/clean.log"
git -C "$repo" switch -qc removed "$clean"
git -C "$repo" rm -qr games/alpha
git -C "$repo" commit -qm 'remove selected game'
rc=0
OG_CI_TREE="$repo" OG_CI_BASE="$base" "$executor/og-local-ci.sh" removed > "$tmp/removed.log" 2>&1 || rc=$?
[ "$rc" = 6 ]
grep -Fq 'release commit does not contain the game folder' "$tmp/removed.log"
git -C "$repo" switch -q main
mkdir -p "$repo/packages/shared"
printf 'shared\n' > "$repo/packages/shared/change.txt"
git -C "$repo" add -A
git -C "$repo" commit -qm shared
OG_CI_TREE="$repo" OG_CI_BASE="$base" "$executor/og-local-ci.sh" shared > "$tmp/shared.log" 2>&1
grep -q '== alpha release gate' "$tmp/shared.log"
grep -q '== beta release gate' "$tmp/shared.log"

# Each bad PR is checked on the same synthetic merge tree that the batch tests.
printf 'ghp_%025d\n' 0 > "$repo/games/alpha/docs/token.md"
git -C "$repo" add -A
git -C "$repo" commit -qm token
token=$(git -C "$repo" rev-parse HEAD)
rc=0
OG_CI_TREE="$repo" OG_CI_BASE="$base" "$executor/og-local-ci.sh" token > "$tmp/token.log" 2>&1 || rc=$?
[ "$rc" = 6 ]
grep -Fq 'games/alpha/docs/token.md: token-like string at line 1' "$tmp/token.log"
git -C "$repo" switch -q -c newline "$clean"
printf 'ghp_%025d\n' 0 > "$repo/games/alpha/docs/"$'line\nbreak.md'
git -C "$repo" add -A
git -C "$repo" commit -qm newline
rc=0
OG_CI_TREE="$repo" OG_CI_BASE="$base" "$executor/og-local-ci.sh" newline > "$tmp/newline.log" 2>&1 || rc=$?
[ "$rc" = 6 ]
grep -Fq 'games/alpha/docs/line\u000abreak.md: token-like string at line 1' "$tmp/newline.log"
git -C "$repo" switch -q -c png "$clean"
python3 - "$repo/games/alpha/docs/mock.png" <<'PY'
from pathlib import Path
import sys
Path(sys.argv[1]).write_bytes(b'x' * (32 * 1024 + 1))
PY
git -C "$repo" add -A
git -C "$repo" commit -qm png
png=$(git -C "$repo" rev-parse HEAD)
rc=0
OG_CI_TREE="$repo" OG_CI_BASE="$base" "$executor/og-local-ci.sh" png > "$tmp/png.log" 2>&1 || rc=$?
[ "$rc" = 6 ]
grep -Fq 'games/alpha/docs/mock.png: asset bytes are not in assets.lock.json' "$tmp/png.log"
rc=0
OG_PUBLISH_CHECK_LOG="$tmp/no-directory/log" OG_CI_TREE="$repo" OG_CI_BASE="$base" "$executor/og-local-ci.sh" no-log > "$tmp/no-log.log" 2>&1 || rc=$?
[ "$rc" = 2 ]
grep -q 'release gate log unavailable' "$tmp/no-log.log"
rc=0
OG_PUBLISH_CHECK_LOG=/dev/full OG_CI_TREE="$repo" OG_CI_BASE="$base" "$executor/og-local-ci.sh" full-log > "$tmp/full-log.log" 2>&1 || rc=$?
[ "$rc" = 2 ]
grep -q 'release gate log unavailable' "$tmp/full-log.log"
mv "$HOME/ogm-stack/packages/gm-cli/dist" "$HOME/ogm-stack/packages/gm-cli/dist.saved"
mkdir "$HOME/ogm-stack/packages/gm-cli/dist"
for exit_status in 0 1; do
  printf 'process.exit(%s);\n' "$exit_status" > "$HOME/ogm-stack/packages/gm-cli/dist/index.js"
  rc=0
  OG_CI_TREE="$repo" OG_CI_BASE="$base" "$executor/og-local-ci.sh" "invalid-$exit_status" > "$tmp/invalid-$exit_status.log" 2>&1 || rc=$?
  [ "$rc" = 2 ]
  grep -q 'release gate unavailable; retry' "$tmp/invalid-$exit_status.log"
done
printf 'setTimeout(() => {}, 60000);\n' > "$HOME/ogm-stack/packages/gm-cli/dist/index.js"
rc=0
OG_PUBLISH_CHECK_TIMEOUT=1s OG_CI_TREE="$repo" OG_CI_BASE="$base" "$executor/og-local-ci.sh" timeout > "$tmp/timeout.log" 2>&1 || rc=$?
[ "$rc" = 2 ]
grep -q 'release gate unavailable; retry' "$tmp/timeout.log"
mv "$HOME/ogm-stack/packages/gm-cli/dist" "$HOME/ogm-stack/packages/gm-cli/dist.fake"
mv "$HOME/ogm-stack/packages/gm-cli/dist.saved" "$HOME/ogm-stack/packages/gm-cli/dist"
rc=0
OGM_DATA_DIR="$tmp/missing" OG_CI_TREE="$repo" OG_CI_BASE="$base" "$executor/og-local-ci.sh" unavailable > "$tmp/unavailable.log" 2>&1 || rc=$?
[ "$rc" = 2 ]
rc=0
ATTACK_HEAD="$clean" OG_CI_TREE="$repo" OG_CI_BASE="$base" "$executor/og-local-ci.sh" changed-head > "$tmp/changed-head.log" 2>&1 || rc=$?
[ "$rc" = 2 ]
grep -q 'tested head changed during install; retry' "$tmp/changed-head.log"

# A singleton batch forwards the full refusal to rework and cannot merge either bad PR.
git init -q --bare -b main "$tmp/remote.git"
git -C "$repo" push -q "$tmp/remote.git" "$base:refs/heads/main" "$token:refs/pull/101/head" "$png:refs/pull/102/head"
mkdir -p "$HOME/games" "$HOME/.aiur/w"
git clone -q "$tmp/remote.git" "$HOME/games/open-games"
git -C "$HOME/games/open-games" remote set-url origin https://github.com/its-everdred/open-games.git
export OG_TEST_REMOTE="$tmp/remote.git"
: > "$CALLS"
OG_BATCH_ID=token "$executor/og-batch.sh" "101@$token@aiur/88" > "$tmp/batch-token.log" 2>&1
grep -Fq 'rework 88 Local CI red' "$CALLS"
grep -Fq 'games/alpha/docs/token.md: token-like string at line 1' "$CALLS"
reject_match '^gh pr merge ' "$CALLS"


: > "$CALLS"
OG_BATCH_ID=png "$executor/og-batch.sh" "102@$png@aiur/88" > "$tmp/batch-png.log" 2>&1
grep -Fq 'rework 88 Local CI red' "$CALLS"
grep -Fq 'games/alpha/docs/mock.png: asset bytes are not in assets.lock.json' "$CALLS"
reject_match '^gh pr merge ' "$CALLS"

# One safe prefix can merge and publish even when the next prefix is rejected.
git -C "$repo" push -q "$tmp/remote.git" "$clean:refs/pull/301/head"
git -C "$repo" reset --hard -q "$clean"
git -C "$repo" switch -q -c success-b "$base"
mkdir -p "$repo/games/beta/docs"
printf 'ghp_%025d\n' 0 > "$repo/games/beta/docs/token.md"
git -C "$repo" add -A
git -C "$repo" commit -qm success-b
success_b=$(git -C "$repo" rev-parse HEAD)
git -C "$repo" rm -q games/beta/docs/token.md
git -C "$repo" commit -qm success-c
success_c=$(git -C "$repo" rev-parse HEAD)
git -C "$repo" push -q "$tmp/remote.git" "$success_b:refs/pull/302/head" "$success_c:refs/pull/303/head"
: > "$CALLS"
FAKE_MERGE_SUCCESS=1 FAKE_MERGE_WORKTREE="$HOME/.aiur/w/og-ci-bsuccess-check" OG_BATCH_ID=success \
  "$executor/og-batch.sh" "301@$clean@manual/example" "302@$success_b@aiur/88" "303@$success_c@aiur/89" > "$tmp/batch-success.log" 2>&1
grep -Fq "gh pr merge 301 --merge --match-head-commit $clean" "$CALLS"
reject_match '^gh pr merge 302 ' "$CALLS"
grep -Fq 'games/beta/docs/token.md: token-like string at line 1' "$CALLS"
grep -q '^publish alpha$' "$CALLS"
reject_match '^publish beta$' "$CALLS"

git --git-dir "$tmp/remote.git" update-ref refs/heads/main "$base"

# The final prefix check refreshes visibility after CI has run.
git -C "$repo" reset --hard -q "$clean"
git -C "$repo" switch -q -c visibility-change "$clean"
printf '{}\n' > "$repo/games/alpha/docs/source.map"
git -C "$repo" add -A
git -C "$repo" commit -qm visibility-change
visibility_head=$(git -C "$repo" rev-parse HEAD)
git -C "$repo" push -q "$tmp/remote.git" "$visibility_head:refs/pull/204/head"
: > "$CALLS"
VISIBILITY_COUNT="$tmp/visibility-count" OG_BATCH_ID=visibility "$executor/og-batch.sh" "204@$visibility_head@aiur/88" > "$tmp/visibility.log" 2>&1
grep -Fq 'source maps leak source on public repositories' "$CALLS"
reject_match '^gh pr merge ' "$CALLS"

# A main update during the prefix check retries rather than merging that stale tree.
: > "$CALLS"
DRIFT_MAIN="$token" OG_BATCH_ID=drift "$executor/og-batch.sh" "204@$visibility_head@aiur/88" > "$tmp/batch-drift.log" 2>&1
grep -q 'main changed during release check; retry' "$tmp/batch-drift.log"
reject_match '^gh pr merge ' "$CALLS"
# A game changed and reverted by the full set was not tested for the earlier prefix.
git -C "$repo" switch -q -c cancelled-a "$base"
mkdir -p "$repo/games/alpha/docs"
printf 'safe\n' > "$repo/games/alpha/docs/cancelled.md"
git -C "$repo" add -A
git -C "$repo" commit -qm cancelled-a
cancelled_a=$(git -C "$repo" rev-parse HEAD)
git -C "$repo" rm -q games/alpha/docs/cancelled.md
git -C "$repo" commit -qm cancelled-b
cancelled_b=$(git -C "$repo" rev-parse HEAD)
git -C "$repo" push -q "$tmp/remote.git" "$cancelled_a:refs/pull/307/head" "$cancelled_b:refs/pull/308/head"
: > "$CALLS"
FAIL_PREFIX_TEST=1 OG_BATCH_ID=cancelled-red "$executor/og-batch.sh" "307@$cancelled_a@aiur/88" "308@$cancelled_b@aiur/89" > "$tmp/cancelled-red.log" 2>&1
grep -q 'prefix affects untested games; running prefix CI' "$tmp/cancelled-red.log"
grep -q '^rework 88 ' "$CALLS"
reject_match '^gh pr merge ' "$CALLS"

# CI runs the critical paths within its shared timeout; the complete fault matrix runs locally or on explicit request.
if [ "${CI:-}" != true ] || [ "${OGM_PUBLISH_CHECK_EXTENDED:-0}" = 1 ]; then
# If a selection disappears after initial validation, the prefix is retried.
: > "$CALLS"
DROP_SELECTION=1 DROP_SELECTION_PR=204 OG_BATCH_ID=delete "$executor/og-batch.sh" "204@$visibility_head@aiur/88" > "$tmp/selection-missing.log" 2>&1
grep -q 'selection unavailable; retry' "$tmp/selection-missing.log"
reject_match '^gh pr merge ' "$CALLS"

: > "$CALLS"
FAIL_SORT=1 OG_BATCH_ID=sort-fail "$executor/og-batch.sh" "204@$visibility_head@aiur/88" > "$tmp/sort-fail.log" 2>&1
grep -q 'game selection union unavailable; retry' "$tmp/sort-fail.log"
reject_match '^gh pr merge ' "$CALLS"

# A clean combined tree cannot let its first, unsafe prefix merge.
git -C "$repo" switch -q -c prefix-a "$clean"
printf 'ghp_%025d\n' 0 > "$repo/games/alpha/docs/token.md"
git -C "$repo" add -A
git -C "$repo" commit -qm prefix-a
prefix_a=$(git -C "$repo" rev-parse HEAD)
git -C "$repo" rm -q games/alpha/docs/token.md
git -C "$repo" commit -qm prefix-b
prefix_b=$(git -C "$repo" rev-parse HEAD)
git -C "$repo" push -q "$tmp/remote.git" "$prefix_a:refs/pull/201/head" "$prefix_b:refs/pull/202/head"
: > "$CALLS"
OG_BATCH_ID=prefix "$executor/og-batch.sh" "201@$prefix_a@aiur/88" "202@$prefix_b@aiur/89" > "$tmp/prefix.log" 2>&1
grep -Fq 'rework 88 Local CI red' "$CALLS"
grep -Fq 'games/alpha/docs/token.md: token-like string at line 1' "$CALLS"
reject_match '^gh pr merge ' "$CALLS"
: > "$CALLS"
DRIFT_MAIN="$token" OG_BATCH_ID=prefix-drift "$executor/og-batch.sh" "201@$prefix_a@aiur/88" "202@$prefix_b@aiur/89" > "$tmp/prefix-drift.log" 2>&1
grep -q 'main changed during release check; retry' "$tmp/prefix-drift.log"
reject_match '^rework ' "$CALLS"
reject_match '^gh pr merge ' "$CALLS"
: > "$CALLS"
HS_ATTENTION="$tmp/attention" OG_BATCH_ID=core-bump "$executor/og-batch.sh" "201@$prefix_a@executor/core-bump" "202@$prefix_b@aiur/89" > "$tmp/core-bump.log" 2>&1
grep -Fq 'core bump PR #201 release gate red' "$tmp/attention"

# A path resembling a network error remains a policy refusal, not a retry.
git -C "$repo" switch -q -c network-name "$clean"
printf 'ghp_%025d\n' 0 > "$repo/games/alpha/docs/error connecting.md"
git -C "$repo" add -A
git -C "$repo" commit -qm network-name
network_name=$(git -C "$repo" rev-parse HEAD)
git -C "$repo" push -q "$tmp/remote.git" "$network_name:refs/pull/203/head"
: > "$CALLS"
OG_BATCH_ID=network "$executor/og-batch.sh" "203@$network_name@aiur/88" > "$tmp/network-name.log" 2>&1
grep -Fq 'rework 88 Local CI red' "$CALLS"
reject_match '^gh pr merge ' "$CALLS"

# Release diagnostics are retained even when the path contains "console".
git -C "$repo" switch -q -c console-name "$clean"
printf 'ghp_%025d\n' 0 > "$repo/games/alpha/docs/console.md"
git -C "$repo" add -A
git -C "$repo" commit -qm console-name
console_name=$(git -C "$repo" rev-parse HEAD)
git -C "$repo" push -q "$tmp/remote.git" "$console_name:refs/pull/205/head"
: > "$CALLS"
OG_BATCH_ID=console "$executor/og-batch.sh" "205@$console_name@aiur/88" > "$tmp/console-name.log" 2>&1
grep -Fq 'games/alpha/docs/console.md: token-like string at line 1' "$CALLS"
reject_match '^gh pr merge ' "$CALLS"

# Stale heads and a failed rework are retryable; neither writes a done key.
: > "$CALLS"
CURRENT_HEAD="$clean" OG_BATCH_ID=stale "$executor/og-batch.sh" "101@$token@aiur/88" > "$tmp/batch-stale.log" 2>&1
reject_match '^rework ' "$CALLS"
grep -q 'exit=5 og-merge 101' "$executor/og-merge-101.log"
: > "$CALLS"
REWORK_STATUS=1 OG_BATCH_ID=rework-fail "$executor/og-batch.sh" "102@$png@aiur/88" > "$tmp/batch-rework-fail.log" 2>&1
grep -q 'exit=2 og-merge 102' "$executor/og-merge-102.log"

: > "$CALLS"
FAIL_PREFIX_INSTALL=host OG_BATCH_ID=cancelled-install "$executor/og-batch.sh" "307@$cancelled_a@aiur/88" "308@$cancelled_b@aiur/89" > "$tmp/cancelled-install.log" 2>&1
grep -q 'ENOSPC' "$tmp/cancelled-install.log"
reject_match '^rework ' "$CALLS"
reject_match '^gh pr merge ' "$CALLS"
: > "$CALLS"
FAIL_PREFIX_INSTALL=killed OG_BATCH_ID=cancelled-killed "$executor/og-batch.sh" "307@$cancelled_a@aiur/88" "308@$cancelled_b@aiur/89" > "$tmp/cancelled-killed.log" 2>&1
grep -q 'exit=2' "$tmp/cancelled-killed.log"
reject_match '^rework ' "$CALLS"
reject_match '^gh pr merge ' "$CALLS"
: > "$CALLS"
BLOCK_PREFIX_LOG=1 OG_BATCH_ID=cancelled-log "$executor/og-batch.sh" "307@$cancelled_a@aiur/88" "308@$cancelled_b@aiur/89" > "$tmp/cancelled-log.log" 2>&1
grep -q 'prefix CI log unavailable; retry' "$tmp/cancelled-log.log"
reject_match '^rework ' "$CALLS"
reject_match '^gh pr merge ' "$CALLS"
: > "$CALLS"
BLOCK_INSTALL_LOG=1 OG_BATCH_ID=cancelled-install-log "$executor/og-batch.sh" "307@$cancelled_a@aiur/88" "308@$cancelled_b@aiur/89" > "$tmp/cancelled-install-log.log" 2>&1
grep -q 'install log unavailable; retry' "$tmp/cancelled-install-log.log"
reject_match '^rework ' "$CALLS"
reject_match '^gh pr merge ' "$CALLS"
rmdir "$TMPDIR/og-ci-cancelled-install-log-prefix-307-install.log"
: > "$CALLS"
FAIL_PREFIX_INSTALL=lock OG_BATCH_ID=cancelled-lock "$executor/og-batch.sh" "307@$cancelled_a@aiur/88" "308@$cancelled_b@aiur/89" > "$tmp/cancelled-lock.log" 2>&1
grep -q '^rework 88 ' "$CALLS"
reject_match '^gh pr merge ' "$CALLS"
: > "$CALLS"
ATTACK_TEST_HEAD="$base" OG_BATCH_ID=cancelled-head "$executor/og-batch.sh" "307@$cancelled_a@aiur/88" "308@$cancelled_b@aiur/89" > "$tmp/cancelled-head.log" 2>&1
grep -q 'candidate changed during prefix CI; retry' "$tmp/cancelled-head.log"
reject_match '^gh pr merge ' "$CALLS"
reject_match '^rework ' "$CALLS"
: > "$CALLS"
ATTACK_TEST_HEAD="$base" FAIL_PREFIX_TEST=1 OG_BATCH_ID=cancelled-head-red "$executor/og-batch.sh" "307@$cancelled_a@aiur/88" "308@$cancelled_b@aiur/89" > "$tmp/cancelled-head-red.log" 2>&1
grep -q 'candidate changed during prefix CI; retry' "$tmp/cancelled-head-red.log"
reject_match '^gh pr merge ' "$CALLS"
reject_match '^rework ' "$CALLS"
: > "$CALLS"
FAKE_MERGE_SUCCESS=1 FAIL_MERGE_PR=308 FAKE_MERGE_WORKTREE="$HOME/.aiur/w/og-ci-bcancelled-check" OG_BATCH_ID=cancelled \
  "$executor/og-batch.sh" "307@$cancelled_a@manual/example" "308@$cancelled_b@aiur/89" > "$tmp/cancelled.log" 2>&1
grep -q 'prefix affects untested games; running prefix CI' "$tmp/cancelled.log"
grep -q '^pnpm --filter ./games/alpha --if-present run test$' "$CALLS"
grep -q '^gh pr merge 307 ' "$CALLS"
grep -q '^publish alpha$' "$CALLS"
git --git-dir "$tmp/remote.git" update-ref refs/heads/main "$base"

# A newly added game makes a shared-change candidate require a fresh CI run.
git -C "$repo" switch -q -c gamma-main "$base"
mkdir -p "$repo/games/gamma"
printf '{"scripts":{"build":"build","test":"test"}}\n' > "$repo/games/gamma/package.json"
printf '{"version":1,"family":"any","pov":"iso","assets":[]}\n' > "$repo/games/gamma/assets.lock.json"
git -C "$repo" add -A
git -C "$repo" commit -qm gamma-main
gamma_main=$(git -C "$repo" rev-parse HEAD)
git -C "$repo" switch -q -c shared-refresh "$base"
mkdir -p "$repo/packages/shared"
printf 'shared change\n' > "$repo/packages/shared/new.txt"
git -C "$repo" add -A
git -C "$repo" commit -qm shared-refresh
shared_head=$(git -C "$repo" rev-parse HEAD)
git -C "$repo" push -q "$tmp/remote.git" "$gamma_main:refs/heads/fixture-gamma" "$shared_head:refs/pull/306/head"
: > "$CALLS"
ADVANCE_MAIN_TO="$gamma_main" FAKE_MERGE_SUCCESS=1 FAKE_MERGE_WORKTREE="$HOME/.aiur/w/og-ci-bselection-change-check" OG_BATCH_ID=selection-change \
  "$executor/og-batch.sh" "306@$shared_head@manual/example" > "$tmp/selection-change.log" 2>&1
grep -q 'prefix affects untested games; running prefix CI' "$tmp/selection-change.log"
grep -q '^pnpm --filter ./games/gamma --if-present run test$' "$CALLS"
grep -q '^gh pr merge 306 ' "$CALLS"
grep -q '^publish gamma$' "$CALLS"
git --git-dir "$tmp/remote.git" update-ref refs/heads/main "$base"

# A later policy change cannot blame an unrelated second PR for the first game.
git -C "$repo" switch -q -c carried-beta "$visibility_head"
mkdir -p "$repo/games/beta/docs"
printf 'safe\n' > "$repo/games/beta/docs/safe.md"
git -C "$repo" add -A
git -C "$repo" commit -qm carried-beta
carried_beta=$(git -C "$repo" rev-parse HEAD)
git -C "$repo" push -q "$tmp/remote.git" "$visibility_head:refs/pull/304/head" "$carried_beta:refs/pull/305/head"
: > "$CALLS"
VISIBILITY_COUNT="$tmp/carried-count" VISIBILITY_FLIP_AT=3 FAKE_MERGE_SUCCESS=1 \
  FAKE_MERGE_WORKTREE="$HOME/.aiur/w/og-ci-bcarried-check" OG_BATCH_ID=carried \
  "$executor/og-batch.sh" "304@$visibility_head@manual/example" "305@$carried_beta@aiur/88" > "$tmp/carried.log" 2>&1
grep -q '^gh pr merge 304 ' "$CALLS"
grep -q 'a previously merged game no longer passes; retry' "$tmp/carried.log"
reject_match '^gh pr merge 305 ' "$CALLS"
reject_match '^rework ' "$CALLS"
git --git-dir "$tmp/remote.git" update-ref refs/heads/main "$base"

source "$root/ops/test/fixtures/publish-check/single.sh"
else
  OGM_PUBLISH_CHECK_SMOKE=1 source "$root/ops/test/fixtures/publish-check/single.sh"
fi
