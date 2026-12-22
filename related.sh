#!/bin/bash
# The browser tests that open a message box, a chat or the Executor's bar, on the build that CI makes. In the second
# worktree and on its own ports, so it can run beside my other job.
export OGM_WEB_E2E_PORT=7915 OGM_WEB_BRIDGE_PORT=7916 OGM_API_PORT=7919
. /home/user/wt/out/3791b/env.sh
R=/home/user/wt/3791l
for i in $(seq 1 60); do grep -q "app ci, exit" $L/first.log 2>/dev/null && break; sleep 10; done
grep -q "app ci, exit" $L/first.log || { echo "the build of main isn't done yet"; exit 3; }
cd $R || exit 1
[ -z "$(git status --short)" ] || { echo "the worktree has changes"; exit 1; }
git checkout -q --detach cloud/3791-box || exit 1
echo "== related, start $(date -u +%H:%M:%SZ) at $(git rev-parse --short=9 HEAD)"
for d in $W/packages/*/; do n=$(basename "$d"); [ -d "$d/dist" ] && { rm -rf packages/$n/dist; cp -r "$d/dist" packages/$n/dist; }; done
cd apps/web
VITE_PRIVATE_GAME_CONVERSATION= timeout 600 pnpm exec vite build > $L/vite-related.log 2>&1; echo "app, exit $?"
node e2e/support/stage-prototype-fixture.mjs > $L/fixture-related.log 2>&1 || echo "fixture failed"
a="edit-composer-contrast edit-composer-errors build-chat chat-bar chat-headers voice-live voice-live-drawer voice-live-hides-chat new-game-talk new-game-logo new-game-header glass-edge limit-reached edit-layout"
b="editor-shell asset-review-drawer editor-task-chat ticket-pinned-navigation ticket-detail ticket-history ticket-workflow activity-board editor-first-walk phone-layouts scroll-edge-header asset-browser-filter app-switch-chat editor-asset-review editor-more editor-tools editor-ui-library new pinned-navigation scenery-preview"
run() { # <name> <specs and options>
  name=$1; shift
  timeout 1200 pnpm exec playwright test "$@" --workers=2 --trace off --output $L/results-related-$name 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -v "^\[web\|^\[browser\|^\s*$" > $L/related-$name.log
  echo "-- $name $(date -u +%H:%M:%SZ)"; grep -E "^\s+[0-9]+ (passed|failed|flaky|skipped)|^\s+\[(desktop|phone)\]|EADDRINUSE" $L/related-$name.log | sort | uniq
}
# This machine's browser calls flex-start flow-start, so the test stops halfway. A copy that takes both words runs to its end.
sed "s/toHaveCSS('align-self', 'flex-start')/toHaveCSS('align-self', \/^fl(ex|ow)-start\$\/)/" e2e/build-chat.spec.ts > e2e/zz-build-chat.spec.ts
run copy e2e/zz-build-chat.spec.ts -g "dictation and live voice"
rm -f e2e/zz-build-chat.spec.ts
for group in a b; do
  specs=""; for s in ${!group}; do [ -f e2e/$s.spec.ts ] && specs="$specs e2e/$s.spec.ts" || echo "no $s"; done
  run $group $specs
done
git status --short | head -5; git checkout -q cloud/3791-limit
echo "== end $(date -u +%H:%M:%SZ)"
