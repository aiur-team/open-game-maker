#!/bin/bash
# Usage: checks.sh api|web|prefs : the checks of the final head that need no browser.
. /home/user/wt/out/3791b/env.sh
cd $W || exit 1
echo "== checks $1, $(date -u +%H:%M:%SZ) at $(git rev-parse --short=9 HEAD) on $(git rev-parse --short=9 origin/main), $(git status --short | wc -l) changed files"
plain() { sed 's/\x1b\[[0-9;]*m//g' "$1"; }
case $1 in
api)
  timeout 580 pnpm --filter "@ogm/api..." build > $L/api-build.log 2>&1; echo "the server and its packages, exit $?"
  ( cd services/api; timeout 500 pnpm exec tsc -p tsconfig.json --noEmit > $L/api-tsc.log 2>&1; echo "types, exit $?"
    timeout 580 pnpm exec vitest run --maxWorkers=2 test/game-conversation test/executor-thread test/build-chat test/voice test/rate-limit test/gameplay > $L/api-tests.log 2>&1; echo "tests, exit $?" )
  plain $L/api-tests.log | grep -E "FAIL|Test Files|Tests  |AssertionError|Error:" | cut -c1-220 | sort | uniq | head -30
  timeout 300 pnpm exec eslint $(git diff --name-only --diff-filter=d origin/main...HEAD -- 'services/*.ts' 'packages/*.ts') > $L/api-eslint.log 2>&1; echo "eslint, exit $?"; tail -10 $L/api-eslint.log
  ;;
web)
  cd apps/web
  timeout 580 pnpm exec tsc --noEmit > $L/tsc.log 2>&1; echo "types, exit $?"; tail -5 $L/tsc.log
  timeout 400 pnpm exec eslint $(cd $W && git diff --name-only --diff-filter=d origin/main...HEAD -- 'apps/web/*.ts' 'apps/web/*.tsx' | sed 's#^apps/web/##') > $L/eslint.log 2>&1; echo "eslint, exit $?"
  timeout 800 pnpm exec vitest run --maxWorkers=2 src/features/build-chat src/features/chat-bar src/components/glass src/app/tokens.test.ts src/routes/admin/ui src/routes/new > $L/vitest.log 2>&1; echo "unit tests, exit $?"
  plain $L/vitest.log | grep -E "Test Files|     Tests|FAIL|timed out" | sort | uniq | head -20
  ;;
prefs)
  node packages/gm-cli/dist/index.js prefs check 2>&1 | grep -v "ExperimentalWarning\|trace-warnings" | tail -3
  ( cd packages/gm-cli; timeout 300 pnpm exec vitest run --maxWorkers=2 test/preferences.test.ts test/gm-core.test.ts > $L/prefs-cli.log 2>&1; echo "gm-cli, exit $?" )
  ( cd packages/game-repo-template; timeout 400 pnpm exec vitest run --maxWorkers=2 test/daemon-files.test.ts test/asset-policy-skill-version.test.ts test/standalone.test.ts > $L/prefs-template.log 2>&1; echo "game-repo-template, exit $?" )
  timeout 300 pnpm --filter ./skills/gm-core test > $L/prefs-skill.log 2>&1; echo "skills/gm-core, exit $?"
  timeout 200 pnpm --filter @ogm/config test > $L/prefs-config.log 2>&1; echo "config, exit $?"
  for f in cli template skill config; do plain $L/prefs-$f.log | grep -E "FAIL|Test Files|Tests  |AssertionError|Error:" | cut -c1-220 | sort | uniq | sed "s/^/$f: /" | head -12; done
  ;;
esac
echo "== end $(date -u +%H:%M:%SZ)"
