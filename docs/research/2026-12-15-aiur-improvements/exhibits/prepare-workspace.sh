#!/usr/bin/env bash
# prepare-workspace.sh [--dry-run] <og|core> <ticket>: build the ticket workspace aiur would (Codex driver, 2026-12-09;
# recipe and citations: docs/research/2026-12-09-codex-driver/workspace.md §4). Reuse or create
# ~/.aiur/w/its-everdred/<repo>/<n> (after_create in a stage dir, then promote), copy aiur's skills/git hooks into a new
# one, sync the ticket branch fast-forward only, host pnpm install when node_modules is missing, then before_run.
# --dry-run: read-only (no fetch, clone, checkout, install or hook); prints what it would do.
# Exit codes: 2 usage, 3 ambiguous dir, 4 after_create failed, 5 branch switch refused (tracked changes),
# 6 diverged from the pushed branch, 7 before_run failed. Last line: `exit=<n> prepare-workspace <kind> <ticket>`.
# after_create clones and installs (og ~3 min): run real creates in the background and wait on the exit= marker.
set -uo pipefail
dry=0; [ "${1:-}" = --dry-run ] && { dry=1; shift; }
kind=${1:-} n=${2:-}
case $kind in
  og)   repo=its-everdred/open-games;      cfg=$HOME/games/open-games/.aiur ;;
  core) repo=its-everdred/open-game-maker; cfg=$HOME/games/open-game-maker-2000/.aiur ;;
  *) echo "usage: prepare-workspace.sh [--dry-run] <og|core> <ticket>" >&2; exit 2 ;;
esac
[[ $n =~ ^[1-9][0-9]*$ ]] || { echo "bad ticket: $n" >&2; exit 2; }
W=$HOME/.aiur/w/$repo/$n
done_() { echo "exit=$1 prepare-workspace $kind $n"; exit "$1"; }
say() { [ $dry = 1 ] && echo "DRY: $*" || echo "$*"; }

hook() { python3 -c 'import sys,yaml; d=yaml.safe_load(open(sys.argv[1])) or {}; v=d.get(sys.argv[2]); print(v if v is not None else "", end="")' "$cfg/hooks" "$1"; }
tmo=$(hook timeout_ms); tmo=${tmo%%[^0-9]*}; tmo=$(( ${tmo:-600000} / 1000 ))   # aiur default 600000 ms

# Hook env = aiur hooks.ex:364-402 (+ AIUR_AGENT_WORKSPACE per run); Erlang vars scrubbed (hooks.ex:102-113).
unset ERL_AFLAGS ERL_FLAGS RELEASE_NODE RELEASE_COOKIE RELEASE_NAME
export THIS_REPOSITORY_URL=https://github.com/$repo.git THIS_BASE_BRANCH=main \
       AIUR_REPO_STATE_PATH=$HOME/.aiur/repo/$repo AIUR_TICKET_BRANCH=aiur/$n \
       AIUR_HOOK_TICKET_IDENTIFIER=$n AIUR_HOOK_TICKET_ID=$n \
       AIUR_GIT_NAME="$(git config --global user.name)" AIUR_GIT_EMAIL="$(git config --global user.email)"

run_hook() {  # <hook name> <cwd>; bash (build gate on in aiur), cwd and timeout as aiur
  local cmd; cmd=$(hook "$1"); [ -n "$cmd" ] || { echo "hook $1: none"; return 0; }
  [ $dry = 1 ] && { echo "DRY: hook $1 in $2 ($(printf '%s\n' "$cmd" | grep -cv '^\s*#') lines, timeout ${tmo}s)"; return 0; }
  echo "hook $1: running in $2"
  ( cd "$2" && AIUR_AGENT_WORKSPACE="$2" timeout -k 10 "$tmo" bash -c "$cmd" ); local rc=$?
  echo "hook $1: exit=$rc"; return $rc
}

valid_checkout() {  # aiur workspace/checkout.ex:10-23
  [ -d "$W" ] && [ "$(git -C "$W" rev-parse --show-toplevel 2>/dev/null)" = "$(realpath "$W")" ] \
    && git -C "$W" rev-parse -q --verify HEAD >/dev/null && git -C "$W" status --porcelain >/dev/null 2>&1
}

# 1. Reuse or create (provisioner.ex:100-127, reconstruction.ex:25-41)
created=0
if valid_checkout; then echo "reuse $W"
elif [ -d "$W" ] && [ -n "$(ls -A "$W" 2>/dev/null)" ]; then
  echo "refuse: $W exists but is not a checkout (aiur: workspace_ambiguous)"; done_ 3
elif [ $dry = 1 ]; then
  echo "DRY: create $W (after_create in a stage dir, then promote; copy aiur skills + git hooks from a sibling)"
  run_hook after_create "<stage>/$n"
  pr=$(gh pr list -R "$repo" --state open --limit 300 --json number,headRefName \
        -q ".[] | select(.headRefName | test(\"^aiur/$n(-|\$)\")) | \"\(.number) \(.headRefName)\"" | head -1)
  echo "DRY: open PR: ${pr:-none}; then host pnpm install if node_modules is missing; then before_run"
  run_hook before_run "$W"
  done_ 0
else
  mkdir -p "$(dirname "$W")"
  stage_root=$(dirname "$W")/.$n.manual-stage-$$; stage=$stage_root/$n
  rm -rf "$stage_root"; mkdir -p "$stage"
  if ! run_hook after_create "$stage"; then rm -rf "$stage_root"; done_ 4; fi
  # The og hook ignores a failed `checkout -b` (12-09: ~/games/open-games had a worktree on aiur/1528, the local clone
  # already had that branch, and the stage came out with an empty index, every tracked file staged as deleted).
  if [ "$(git -C "$stage" status --porcelain --untracked-files=no 2>/dev/null | wc -l)" != 0 ] || ! git -C "$stage" rev-parse -q --verify HEAD >/dev/null; then
    echo "after_create left a broken checkout ($(git -C "$stage" status --porcelain --untracked-files=no 2>/dev/null | wc -l) tracked changes); stage kept at $stage_root"; done_ 4; fi
  rmdir "$W" 2>/dev/null; mv "$stage" "$W" && rmdir "$stage_root" || done_ 4
  created=1
fi
cd "$W" || done_ 4

# 2. aiur's own support for a NEW workspace (agent_support.ex:9-40): aiur/ce skills + .codex links, attribution
#    git hooks, excludes. Copied from the newest sibling workspace; .aiur-runtime (App gh, build gate) is not reproduced.
if [ $created = 1 ]; then
  sib=$(ls -td "$HOME/.aiur/w/$repo"/[0-9]*/.codex/skills 2>/dev/null | grep -v "/$n/" | head -1); sib=${sib%/.codex/skills}
  mkdir -p .claude/skills
  if [ -n "$sib" ]; then
    for l in "$sib"/.codex/skills/*; do s=$(basename "$l"); [ -e ".claude/skills/$s" ] || cp -a "$sib/.claude/skills/$s" .claude/skills/ 2>/dev/null; done
    mkdir -p .codex/skills
    for d in .claude/skills/*/; do s=$(basename "$d"); [ -f "$d/SKILL.md" ] && ln -sfn "../../.claude/skills/$s" ".codex/skills/$s"; done
    for h in pre-push commit-msg; do [ -f "$sib/.git/hooks/$h" ] && cp -n "$sib/.git/hooks/$h" .git/hooks/; done
  else echo "warn: no sibling workspace to copy aiur skills/git hooks from"; fi
  printf '%s\n' logs/ .aiur-runtime/ /.claude/skills/ /.codex/skills/ /.agents/skills/ .claude/settings.local.json >> .git/info/exclude
fi
[ $dry = 1 ] || mkdir -p .aiur-runtime/tmp   # the driver's per-worker TMPDIR

# 3. Branch sync (aiur does NOT do this on reuse). Choice mirrors provisioner.ex:46-66:
#    current ticket branch > open PR's ticket branch > aiur/<n>. Fast-forward only; never discard.
cur=$(git symbolic-ref -q --short HEAD || true)
pr=$(gh pr list -R "$repo" --state open --limit 300 --json number,headRefName \
      -q ".[] | select(.headRefName | test(\"^aiur/$n(-|\$)\")) | \"\(.number) \(.headRefName)\"" | head -1)
if [[ $cur =~ ^aiur/$n(-|$) ]]; then B=$cur; elif [ -n "$pr" ]; then B=${pr#* }; else B=aiur/$n; fi
[ -n "$pr" ] && [ "${pr#* }" != "$B" ] && echo "warn: workspace branch $B but PR #${pr%% *} is on ${pr#* }"
tracked_dirty=$(git status --porcelain --untracked-files=no | wc -l)
if [ $dry = 1 ]; then
  remote=$(git ls-remote origin "refs/heads/$B" 2>/dev/null | cut -f1); main=$(git ls-remote origin refs/heads/main | cut -f1)
  if [ "$cur" != "$B" ]; then
    [ "$tracked_dirty" = 0 ] && echo "DRY: checkout -B $B ${remote:-origin/main}" || echo "DRY: would refuse (exit 5): on '${cur:-detached}' with tracked changes, want $B"
  elif [ -n "$remote" ]; then
    if [ "$(git rev-parse HEAD)" = "$remote" ]; then echo "DRY: $B already at origin"
    elif git cat-file -e "$remote" 2>/dev/null && git merge-base --is-ancestor HEAD "$remote"; then echo "DRY: fast-forward $B to origin ($remote)"
    elif git merge-base --is-ancestor HEAD origin/main 2>/dev/null && [ "$tracked_dirty" = 0 ]; then echo "DRY: $B has no own commits (on main): checkout -B $B origin ($remote)"
    else echo "DRY: fetch $B then fast-forward, keep unpushed commits, or refuse (exit 6) if diverged"; fi
  elif git cat-file -e "$main" 2>/dev/null && [ "$(git rev-parse HEAD)" = "$main" ]; then echo "DRY: $B unpushed, already at main"
  else echo "DRY: $B unpushed: fast-forward to origin/main if it has no own commits"; fi
  [ -f pnpm-lock.yaml ] && [ ! -d node_modules ] && echo "DRY: host pnpm install --frozen-lockfile (node_modules missing)"
  run_hook before_run "$W"
  echo "workspace=$W branch=${cur:-detached} head=$(git rev-parse --short HEAD) pr=${pr:-none} tracked_dirty=$tracked_dirty"
  done_ 0
fi
git fetch -q origin main || done_ 6
remote=; git fetch -q origin "$B" 2>/dev/null && remote=$(git rev-parse FETCH_HEAD)
if [ "$cur" != "$B" ]; then
  [ "$tracked_dirty" = 0 ] || { echo "refuse: on '${cur:-detached}' with tracked changes, want $B"; done_ 5; }
  git checkout -q -B "$B" "${remote:-origin/main}" || done_ 5          # = checkout.ex:86-100 / hook's origin/main
elif [ -n "$remote" ]; then
  if   git merge-base --is-ancestor HEAD "$remote"; then git merge -q --ff-only "$remote" || done_ 6
  elif git merge-base --is-ancestor "$remote" HEAD; then echo "note: $(git rev-list --count "$remote"..HEAD) unpushed local commit(s) kept"
  elif [ "$tracked_dirty" = 0 ] && git merge-base --is-ancestor HEAD origin/main; then   # no own commits: after_create branched off main (12-12 core 2584/2538)
    echo "note: $B had no own commits (on main); checking out the pushed branch"
    git checkout -q -B "$B" "$remote" || done_ 6
    git rev-parse -q --verify "refs/remotes/origin/$B" >/dev/null && git branch -q -u "origin/$B"
  else echo "refuse: $B diverged from origin (local/remote $(git rev-list --left-right --count HEAD..."$remote"))"; done_ 6; fi
elif git merge-base --is-ancestor HEAD origin/main; then git merge -q --ff-only origin/main || done_ 6   # unpushed, no own commits
fi

# 3b. No background git maintenance in worker workspaces: a detached cruft repack (14 x 350 MB pack-objects) pinned og-12 at its 4 GB cap and drove ogm-games.slice pressure to 19.7 (2026-12-12).
git config gc.auto 0; git config maintenance.auto false

# 4. Host-side deps (EROFS note): og after_create swallows install failures; core never installs.
if [ -f pnpm-lock.yaml ] && [ ! -d node_modules ]; then
  echo "host pnpm install (node_modules missing)"
  CI=true pnpm install --offline --frozen-lockfile >/dev/null 2>&1 || CI=true pnpm install --frozen-lockfile >/dev/null 2>&1 || echo "warn: pnpm install failed"
fi
mkdir -p "/run/user/$(id -u)/ogm-verify"

# 5. before_run, every time (refresh.ex:211-221). og: deps-fresh, skills recopy, gm shim, preview grant. core: none.
run_hook before_run "$W" || done_ 7

echo "workspace=$W branch=$(git symbolic-ref -q --short HEAD) head=$(git rev-parse --short HEAD) pr=${pr:-none} tracked_dirty=$(git status --porcelain --untracked-files=no | wc -l) untracked=$(git status --porcelain | grep -c '^??')"
done_ 0
