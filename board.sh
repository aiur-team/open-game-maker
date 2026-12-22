#!/bin/bash
# Usage: board.sh <build>:<dist folder>... : the message box in each build beside its board, and `gm design compare` for each state.
. /home/user/wt/out/3791b/env.sh
cd $W/apps/web || exit 1
B=$L/board; mkdir -p $B
echo "== start $(date -u +%H:%M:%SZ)"
for pair in "$@"; do
  build=${pair%%:*}; dist=${pair#*:}
  rm -rf dist; cp -r "$dist" dist
  cp $L/scratch/zz-board-3791.spec.ts e2e/
  BOARD_OUT=$B BOARD_BUILD=$build timeout 900 pnpm exec playwright test e2e/zz-board-3791.spec.ts --project desktop --workers=2 --trace off --output $L/results-board-$build 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -v "^\[web\|^\[browser\|^\s*$"
  rm -f e2e/zz-board-3791.spec.ts
done
cd $W
for build in before after both; do
  for state in idle text dictate muted live chips editor-390x844 editor-844x390 editor-1440x900 foot-TicketChat; do
    [ -f $B/board-$state.png ] && [ -f $B/$build-$state.png ] || continue
    [ -f $B/differences-$state.txt ] || echo "to be written" > $B/differences-$state.txt
    echo "-- $build $state"
    node packages/gm-cli/dist/index.js design compare --board $B/board-$state.png --build $B/$build-$state.png --differences $B/differences-$state.txt --out $B/$build-$state 2>&1 | grep -v "ExperimentalWarning\|trace-warnings"
  done
done
echo "== end $(date -u +%H:%M:%SZ)"
