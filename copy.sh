#!/bin/bash
# The shared test of the message box through dictation and a live call. This machine's browser says flow-start and
# flow-end where CI's says flex-start and flex-end, so the test stops halfway here, on main too. A copy that takes both
# words runs to its end, on the build that CI makes.
. /home/user/wt/out/3791b/env.sh
cd $W/apps/web || exit 1
rm -rf dist; cp -r $L/dist-ci dist
sed -E "s/toHaveCSS\('align-self', 'flex-(start|end)'\)/toHaveCSS('align-self', \/^fl(ex|ow)-\1\$\/)/" e2e/build-chat.spec.ts > e2e/zz-build-chat.spec.ts
timeout 600 pnpm exec playwright test e2e/zz-build-chat.spec.ts -g "dictation and live voice" --workers=2 --trace off --output $L/results-copy 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -v "^\[web\|^\[browser\|^\s*$" > $L/copy.log
rm -f e2e/zz-build-chat.spec.ts
echo "shared composer test, both words: $(grep -E "^\s+[0-9]+ (passed|failed|flaky|skipped)|EADDRINUSE" $L/copy.log | tr -s ' \n' ' ')"
