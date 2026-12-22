#!/bin/bash
# After #3942: which of my tests fail on main, and which on my branch? And the server's checks.
. /home/user/wt/out/3791b/env.sh
M=/home/user/wt/3791l
echo "== first $(date -u +%H:%M:%SZ), branch $(git -C $W rev-parse --short=9 HEAD), main $(git -C $W rev-parse --short=9 origin/main), $(git -C $W status --short | wc -l) changed files"
( cd $W && timeout 580 pnpm --filter "@ogm/api^..." --filter "@ogm/web^..." build > $L/packages-build.log 2>&1; echo "packages, exit $?" )
# main itself, in the second worktree
cd $M && [ -z "$(git status --short)" ] && git checkout -q --detach origin/main && echo "main is at $(git rev-parse --short=9 HEAD)"
for d in $W/packages/*/; do n=$(basename "$d"); [ -d "$d/dist" ] && { rm -rf packages/$n/dist; cp -r "$d/dist" packages/$n/dist; }; done
build() { # <worktree> <kind> <private chat flag>
  ( cd $1/apps/web && VITE_PRIVATE_GAME_CONVERSATION=$3 timeout 600 pnpm exec vite build > $L/vite-$2.log 2>&1; echo "app $2, exit $?"
    node e2e/support/stage-prototype-fixture.mjs > $L/fixture.log 2>&1 || echo "fixture failed"
    rm -rf $L/dist-$2; cp -r dist $L/dist-$2 )
}
build $M before 1
build $W ci ''
build $W after 1
cd $W/apps/web
for kind in before after ci; do
  rm -rf dist; cp -r $L/dist-$kind dist
  timeout 900 pnpm exec playwright test e2e/composer-several-lines.spec.ts --workers=2 --trace off --output $L/results-new-$kind 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -v "^\[web\|^\[browser\|^\s*$" > $L/new-$kind.log
  echo "new spec, $kind: $(grep -E "^\s+[0-9]+ (passed|failed|flaky|skipped)|EADDRINUSE" $L/new-$kind.log | tr -s ' \n' ' ')"
  grep -E "^\s+\[(desktop|phone)\]" $L/new-$kind.log | sort | uniq
done
echo "-- tests done $(date -u +%H:%M:%SZ)"
$L/board.sh before:$L/dist-before after:$L/dist-after > $L/board.log 2>&1
echo "board:"; grep -E "[0-9]+ (passed|failed)|^-- |design compare:|EADDRINUSE|^place app" $L/board.log
$L/drawn.sh before after
for kind in before after; do
  rm -rf $L/$kind; $L/walk.sh $L/dist-$kind $L/$kind > $L/walk-$kind.log 2>&1
  echo "walk $kind: $(grep -E "[0-9]+ (passed|failed)|✘|EADDRINUSE" $L/walk-$kind.log | tr -s ' \n' ' ')"
done
echo "== end $(date -u +%H:%M:%SZ)"
