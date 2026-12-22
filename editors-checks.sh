#!/bin/bash
# Part 2 (everybody who may edit may write): types, lint and the tests around the chats, in the second worktree.
. /home/user/wt/out/3791b/env.sh
O=/home/user/wt/out/3791b; MINE=/home/user/wt/3791b
cd /home/user/wt/3791l || exit 1
[ -z "$(git status --short)" ] || { echo "the worktree has changes"; exit 1; }
git checkout -q --detach cloud/3791-editors || exit 1
echo "== part 2 start $(date -u +%H:%M:%SZ) at $(git rev-parse --short=9 HEAD)"
for d in $MINE/packages/*/; do n=$(basename "$d"); [ -d "$d/dist" ] && [ ! -d packages/$n/dist ] && cp -r "$d/dist" packages/$n/dist && echo "copied the built $n"; done
base=$(git merge-base HEAD origin/main)
( cd services/api
  timeout 600 pnpm exec tsc -p tsconfig.json --noEmit > $O/editors-api-tsc.log 2>&1; echo "api types, exit $?"; head -20 $O/editors-api-tsc.log
  timeout 900 pnpm exec vitest run --maxWorkers=2 test/game-conversation test/executor-thread test/build-chat test/voice test/blobs > $O/editors-api.log 2>&1; echo "api tests, exit $?" )
sed 's/\x1b\[[0-9;]*m//g' $O/editors-api.log | grep -E "FAIL|Test Files|     Tests  |AssertionError|Error:" | cut -c1-220 | sort | uniq | head -40
( cd apps/web
  timeout 600 pnpm exec tsc --noEmit > $O/editors-web-tsc.log 2>&1; echo "web types, exit $?"; head -20 $O/editors-web-tsc.log
  timeout 900 pnpm exec vitest run --maxWorkers=2 src/features/build-chat src/features/editor/ChatSwitchedOff.test.tsx src/routes/catalogue src/routes/game > $O/editors-web.log 2>&1; echo "web tests, exit $?" )
sed 's/\x1b\[[0-9;]*m//g' $O/editors-web.log | grep -E "FAIL|Test Files|     Tests  |AssertionError|Error:" | cut -c1-220 | sort | uniq | head -40
timeout 400 pnpm exec eslint $(git diff --name-only --diff-filter=d $base HEAD -- '*.ts' '*.tsx') > $O/editors-eslint.log 2>&1; echo "eslint, exit $?"; tail -20 $O/editors-eslint.log
git status --short | head -5; git checkout -q cloud/3791-limit
$O/sheets.sh > $O/sheets.log 2>&1; cat $O/sheets.log
echo "== end $(date -u +%H:%M:%SZ)"
