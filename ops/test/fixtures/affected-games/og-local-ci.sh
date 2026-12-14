#!/usr/bin/env bash
# Open-Games Actions is billing-blocked (private repo, 2026-11-07): replay ci.yml's required job locally for one PR.
# Usage: og-local-ci.sh <pr>. Prints "exit=<n> og-ci <pr>" as its last line.
set -uo pipefail
P=$1; OG=$HOME/games/open-games; W=$HOME/.aiur/w/og-ci-$P
GH=(-c 'credential.helper=!gh auth git-credential'); U=https://github.com/its-everdred/Open-Games
# Batch mode (og-batch.sh): OG_CI_TREE is a worktree the caller already built (main + the batch's PRs merged in order) and
# OG_CI_BASE the main it started from; the caller owns the worktree, so nothing here fetches, merges or removes it.
if [ -n "${OG_CI_TREE:-}" ]; then W=$OG_CI_TREE; base=$OG_CI_BASE
else
git -C "$OG" "${GH[@]}" fetch -q $U "+refs/pull/$P/head:refs/remotes/pr/$P" "+main:refs/remotes/og/main" || { echo "exit=2 og-ci $P"; exit 2; }
rm -rf "$W"; git -C "$OG" worktree prune; git -C "$OG" worktree add -q --detach "$W" "pr/$P" || { echo "exit=2 og-ci $P"; exit 2; }
want=$(gh pr view $P -R its-everdred/open-games --json headRefOid -q .headRefOid); [ "$(git -C "$W" rev-parse HEAD)" = "$want" ] || { echo "stale pr ref; retry"; git -C "$OG" worktree remove --force "$W"; echo "exit=3 og-ci $P"; exit 3; }
git -C "$W" -c user.name=ci -c user.email=ci@local merge -q --no-edit og/main >/dev/null 2>&1 || { echo "conflicts with main"; git -C "$OG" worktree remove --force "$W"; echo "exit=4 og-ci $P"; exit 4; }   # test what GitHub would merge
base=$(git -C "$W" rev-parse og/main)
echo "$want" > "$(dirname "$(readlink -f "$0")")/.og-ci-$P.sha"   # og-merge merges only this tested head (2026-11-13)
fi
cd "$W"; export OGM_ASSETS_ROOT=$HOME/games/open-game-maker-2000/assets-local
export OGM_BLOB_ROOT="$(python3 -c 'import re,sys;print(next((m.group(1).strip().strip("\"\x27") for l in open(sys.argv[1]) for m in [re.match(r"\s*(?:export\s+)?OGM_BLOB_ROOT=(.*)",l)] if m),""))' $HOME/.config/ogm/env/games.env)"   # blob-backed assets fail the build tests without it (2026-11-13)
r=0; pnpm install --frozen-lockfile > /tmp/og-ci-$P-install.log 2>&1 || { r=1; echo "== install failed"; tail -25 /tmp/og-ci-$P-install.log; }
# Selection (Kevin, 2026-11-20): a PR runs only its own games' tests, plus the cross-game checks of anything shared it
# changed. Never the full suite: one game's slow or flaky tests must not block or slow another game's PR.
#   - games/<g>/** changed      -> typecheck + test + build of <g> only
#   - shared files changed       -> (vendor/ core bump, lockfile, root package.json, workspace, tsconfig.base, packages/)
#                                  every game is affected: typecheck + test + build of each, one game at a time, each
#                                  with its own retry (Kevin: "core changes should run all affected tests")
#   - nothing of either (docs, review media, scripts) -> nothing to run
# The old "...[base]" filter fell back to every package when it matched nothing, so docs-only PRs ran all three games.
changed=$(git diff --name-only "$base" HEAD)
mine=$(printf '%s\n' "$changed" | sed -n 's#^games/\([^/]*\)/.*#\1#p' | sort -u | while read -r g; do [ -f "games/$g/package.json" ] && echo "$g"; done)
shared=$(printf '%s\n' "$changed" | grep -cE '^(vendor/|pnpm-lock\.yaml$|package\.json$|pnpm-workspace\.yaml$|tsconfig\.base\.json$|packages/)')
all=$(for d in games/*/package.json; do basename "$(dirname "$d")"; done)
echo "selection: games=[$(echo $mine)] shared_files=$shared"
run_step(){ # <game> <step>
  local g=$1 s=$2 log=/tmp/og-ci-$P-$g-$s.log
  echo "== $g $s"; pnpm --filter "./games/$g" --if-present run "$s" > "$log" 2>&1 && { tail -3 "$log"; return 0; }
  # Timing tests flake under host load (2026-11-19): retry the test step once, for this game only.
  if [ "$s" = test ]; then echo "== $g test failed; retrying once (load $(cut -d' ' -f1 /proc/loadavg))"; grep -aE 'FAIL ' "$log" | head -5
    pnpm --filter "./games/$g" --if-present run "$s" > "$log" 2>&1 && { tail -3 "$log"; return 0; }; fi
  tail -25 "$log"; echo "== $g $s FAILED"; return 1; }
if [ $r = 0 ]; then
  if [ -z "$mine" ] && [ "$shared" = 0 ]; then echo "no game or shared changes: nothing to run"; fi
  for g in $mine; do for s in typecheck test build; do run_step "$g" "$s" || { r=1; break; }; done; done
  if [ "$shared" != 0 ]; then for g in $all; do printf '%s\n' $mine | grep -qx "$g" && continue
    for s in typecheck test build; do run_step "$g" "$s" || { r=1; break; }; done; done; fi
fi
# Blank-build gate (core #776/#779): every game whose build made a dist must boot to a non-blank, ready frame. Skipped until the vendored gm has `check boot`.
if [ $r = 0 ]; then for d in "$W"/games/*/dist; do g=$(dirname "$d"); [ -x "$g/node_modules/.bin/gm" ] || continue; grep -rqs "check boot\|'boot'" "$g/node_modules/@ogm/gm-cli/dist/commands/check" 2>/dev/null || { echo "gm check boot not vendored yet: skipped $(basename "$g")"; continue; }; echo "== boot $(basename "$g")"; (cd "$g" && ./node_modules/.bin/gm check boot --dist dist) > /tmp/og-ci-$P-boot.log 2>&1 || r=1; tail -8 /tmp/og-ci-$P-boot.log; done; fi
cd /; [ -n "${OG_CI_TREE:-}" ] || git -C "$OG" worktree remove --force "$W"; echo "exit=$r og-ci $P"; exit $r
