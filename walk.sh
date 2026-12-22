#!/bin/bash
# Usage: walk.sh <built app folder> <folder for pictures> [hosts]. Serves that build and walks through every chat with the message box.
. /home/user/wt/out/3791b/env.sh
cd $W/apps/web || exit 1
[ "$1" = dist ] || { rm -rf dist; cp -r "$1" dist; }
cp $L/scratch/zz-box-3791.spec.ts e2e/
export VITE_PRIVATE_GAME_CONVERSATION=1 WALK_OUT="$2"; [ -n "$3" ] && export WALK_ONLY="$3"
timeout 1500 pnpm exec playwright test e2e/zz-box-3791.spec.ts --project desktop --workers=2 --trace off 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -v "^\s*$"
rm -f e2e/zz-box-3791.spec.ts
