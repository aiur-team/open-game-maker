# Ticket workspaces: what aiur builds, and how to build the same by hand

Spike research, 2026-12-09 ~07:30Z. Read-only (exception: one `git fetch origin main aiur/<n>` in each of the six
workspaces in §3 to measure staleness; it moved only remote-tracking refs and FETCH_HEAD).

Source citations are to the running aiur release: `~/.aiur/ogm-release/AIUR_BUILD_STAMP` says `source_sha=b647ed64`
(built 2026-12-06T19:49Z). Line numbers are taken from `~/.aiur/ogm-release-src` at HEAD `6f22f676`. Every
workspace file cited is byte-identical between b647ed64 and HEAD (`git diff --stat b647ed64 HEAD --
src/lib/aiur/workspace.ex src/lib/aiur/workspace/ src/lib/aiur/config/schema/hooks.ex` is empty). Paths below are
relative to `~/.aiur/ogm-release-src/src/lib/aiur/` unless stated. Don't cite `~/github/aiur`: that checkout's `main`
is at 0f692a45 (2026-10-31).

## 1. How aiur creates and reuses a workspace

### Path
`<workspace.root>/<owner>/<repo>/<ticket>`. `workspace.root: ~/.aiur/w` in both configs, and the repo segment comes
from `tracker.repo` (`workspace/layout.ex:33-47`, `:111-127`). That gives:

| Repo | Hook/config dir | Workspace |
|---|---|---|
| Open-Games (`og`) | `~/games/open-games/.aiur/` (`repo: its-everdred/open-games`) | `~/.aiur/w/its-everdred/open-games/<n>` |
| Core (`core`) | `~/games/open-game-maker-2000/.aiur/` (`repo: its-everdred/open-game-maker`) | `~/.aiur/w/its-everdred/open-game-maker/<n>` |

`~/.aiur/w/its-everdred/{Open-Games,open-game-maker-2000}` are leftovers from before the repo renames. Current
tickets don't use them.

### Lifecycle (local worker, the only kind here)
1. Dispatch: `agent_runner.ex:175` calls `Workspace.create_for_issue`. `workspace.ex:68-93` resolves the branch, then
   `Provisioner.ensure_workspace`:
   - **Reuse:** if the path is a valid checkout (a directory whose `git rev-parse --show-toplevel` is the path itself,
     `HEAD` verifies, and `git status` works: `workspace/checkout.ex:10-23`), it is reused as is, with
     `created?=false` (`workspace/provisioner.ex:100-127`). **after_create does not run, and nothing is fetched or
     checked out.** aiur never moves a reused workspace's branch to the PR head.
   - A non-empty directory that is not a checkout is refused (`:workspace_ambiguous`, `provisioner.ex:197-203`).
   - **Create:** prewarm is off in both configs (`prewarm.enabled: false`), so `bootstrap.ex:298-327` takes the cold
     path. aiur's own `Checkout.checkout_fresh_branch` (the materialize path, `checkout.ex:27-51`, `materialize.ex:27`)
     is not used.
2. `finish_provisioning` (`workspace.ex:95-109`) runs these in order:
   1. `Hooks.run_after_create` (only when created). It runs in a **staging dir**,
      `<parent>/.<n>.aiur-stage-<token>/<n>`, which is renamed onto the workspace path on success
      (`workspace/hooks.ex:25-29`, `workspace/reconstruction.ex:25-41,121-128`). The basename is still `<n>`, which
      the hooks rely on (`issue_id="$(basename "$PWD")"`).
   2. `Trash.install_links` (`workspace/trash.ex:63`).
   3. `GitMetadata.ensure_agent_logs_excluded`.
   4. The GitHub preflight.
   5. `maybe_install_agent_support` (`workspace/provisioner/agent_support.ex:9-16,33-40`), which installs:
      - AgentSkills: aiur-agent, aiur-command and the ce-* skills, copied into `.claude/skills/` and linked from
        `.codex/skills/<s> -> ../../.claude/skills/<s>`.
      - AgentGitHubGuard: `.aiur-runtime/{bin,gh,github-quota}`, a gh wrapper with its own `GH_CONFIG_DIR`
        (`config/config.exs:65`).
      - AgentBuildGuard: `.aiur-runtime/build-bin`.
      - AgentAiurLauncher.
      - AgentScratch: `.aiur-runtime/tmp`, used as TMPDIR.
      - AttributionGuard: `.git/hooks/pre-push` and `commit-msg` that refuse AI `Co-authored-by` lines.
      - The `.git/info/exclude` lines `logs/`, `.aiur-runtime/`, `/.claude/skills/`, `/.codex/skills/`,
        `/.agents/skills/` and `.claude/settings.local.json`.
   6. `mark_workspace_ready`.

   If a step fails and the directory is not a valid checkout, it is removed (`workspace.ex:117-125`).
3. **before_run** runs before every worker run, on both create and reuse (`agent_runner.ex:231`,
   `agent_runner/before_run.ex:10`, then `workspace.ex:140-148`, then `workspace/refresh.ex`):
   1. Recover stale git locks.
   2. `PendingRestack.apply`.
   3. The repo's `before_run` hook (`refresh.ex:211-221`).
   4. `finalize_before_run_workspace` (`refresh.ex:159-166`): attribution guard, removal of empty files that the base
      deleted, making git metadata writable, and seeding the bootstrap image.
   5. `ensure_dispatch_ready` repairs any missing agent support (`workspace.ex:158-207`).

   If the hook exits 65 on a todo dispatch, aiur saves the WIP and recreates the workspace (`refresh.ex:55-108,250`).
   Our hooks never exit 65.
4. **after_run** runs after the run (`agent_runner.ex:235`) and its failures are ignored (`hooks.ex:36-49`).
   Neither repo defines one.

### Branch naming
- The canonical name is `aiur/<n>-<up to 4 title words>`, falling back to `aiur/<n>`. Any `aiur/<n>` or
  `aiur/<n>-slug` counts as the ticket's branch (`~/.aiur/ogm-release-src/packages/elixir/backends/lib/aiur/ticket_branch.ex:25-46`,
  `workspace/context.ex:31-32`).
- `resolve_branch_name` (`provisioner.ex:46-66`) chooses in this order:
  1. a continuation PR head ref;
  2. the workspace's current branch, if it is a ticket branch;
  3. on a todo dispatch, the canonical name;
  4. the head of an open PR whose head is a ticket branch;
  5. the canonical name.
- The result is only exported to hooks as `AIUR_TICKET_BRANCH` (`hooks.ex:395-397`). **Both repos' after_create hooks
  ignore it and hardcode `aiur/${issue_id}`**, so every live branch here is plain `aiur/<n>` (PRs #1574, #2170 and #2188
  confirm it).

### Hook execution environment (`hooks.ex:95-153,364-402`)
- Runs `bash -c "<hook>"` when the build gate is on (`max_concurrent_builds` is 2 for og and 3 for core, so it is
  on); otherwise it runs `sh -c`.
- cwd is the stage (after_create) or the workspace.
- Erlang distribution vars are scrubbed (`ERL_AFLAGS`, `RELEASE_NODE`, `RELEASE_COOKIE`, ...).
- Timeout: `timeout_ms` from the hooks file. og sets 1 500 000; core has none, so the default 600 000 applies
  (`config/schema/hooks.ex:20-22`). On timeout the process group is killed.
- Exported variables:
  - `THIS_REPOSITORY_URL=https://github.com/<owner>/<repo>.git`
  - `THIS_BASE_BRANCH=main`
  - `AIUR_REPO_STATE_PATH=~/.aiur/repo/<owner>/<repo>`
  - `AIUR_TICKET_BRANCH`
  - `AIUR_GIT_NAME`, `AIUR_GIT_EMAIL`
  - `AIUR_HOOK_TICKET_ID` (tracker id), `AIUR_HOOK_TICKET_IDENTIFIER=<n>`, `AIUR_HOOK_RUNNER_PID`
  - `AIUR_AGENT_WORKSPACE=<cwd>`
  - `AIUR_BUILD_GATE_BIN`, with PATH prefixed by the build-guard bin.

  The only ones our hooks read are `THIS_REPOSITORY_URL`, `THIS_BASE_BRANCH` and `AIUR_HOOK_TICKET_IDENTIFIER` (the
  last via `repository-hook.ts`).

### The hooks, in full

**Open-Games** (`~/games/open-games/.aiur/hooks`, 2026-12-03):
- **after_create**:
  1. Hardlinked local clone: `git clone -q --no-checkout ~/games/open-games .`, then `remote set-url origin
     $THIS_REPOSITORY_URL`, then `fetch --prune`. If that fails, it falls back to a network clone. The local checkout's
     `main` is from 11-09 and it sits detached on `executor/core-bump`, so freshness comes entirely from that fetch.
  2. `git checkout -b aiur/<n>` from `origin/aiur/<n>` if that branch exists, else from `origin/main`.
  3. `CI=true pnpm install --offline --frozen-lockfile`, then the same online, `|| true`. **An install failure is
     silent.**
  4. `executor/materialize-workspace.sh`:
     - `assets-local` becomes a symlink to `~/games/open-game-maker-2000/assets-local`.
     - `rm -rf .claude/skills`, then a tar copy of `~/ogm-stack/skills` (no node_modules).
     - `assets-local`, `.claude/skills` and `.gm-mock` are added to `.git/info/exclude`.
  5. `executor/gm-latest-shim.sh`: `node_modules/.bin/gm` becomes `exec node ~/ogm-stack/packages/gm-cli/dist/index.js`.
     It is a no-op without `node_modules/.bin`.
  6. `node ~/ogm-stack/scripts/preview/repository-hook.ts create || true`:
     - fetches the issue with `gh api`;
     - needs exactly one `game:` label and an open issue, or it throws (swallowed by `|| true`);
     - writes a grant to `~/.config/ogm/preview-repos/<sha(repo)>/grants/<sha(realpath cwd)>.json` and
       `.gm/context/preview.json`, a 2-hour HMAC token;
     - bootstraps the planner when the issue has `ogm:planner-child`.

     In after_create this grant is keyed to the *stage* path. The before_run rerun writes the real one, and aiur
     behaves the same way.
- **before_run**:
  1. `executor/ws-deps-fresh.sh` reinstalls when `sha256(pnpm-lock.yaml)` differs from `node_modules/.ogm-lock-sha`
     (600 s timeout, no-op without `node_modules`).
  2. Recopies `~/ogm-stack/skills` over `.claude/skills` when `git -C ~/ogm-stack rev-parse HEAD:skills` differs from
     `.claude/skills/.tree`. It copies over without deleting, so aiur's own skills survive.
  3. `gm-latest-shim.sh`.
  4. `repository-hook.ts create`.
- **before_remove**: removes the preview grant, then copies ignored, untracked files to
  `~/.aiur/trash/open-games/<n>-<ts>`.
- **timeout_ms**: 1 500 000.

**Core** (`~/games/open-game-maker-2000/.aiur/hooks`, 2026-11-21):
- **after_create**:
  1. A plain network `git clone "$THIS_REPOSITORY_URL" .`.
  2. `git checkout -b aiur/<n> origin/main`. **It does not resume an existing `origin/aiur/<n>`.**
  3. `assets-local` becomes a symlink to the shared library, and is excluded.
  4. Copies every `skills/<name>` that has a `SKILL.md` and is missing from `.claude/skills/<name>`, and excludes each
     one.
  5. **No `pnpm install`, no gm shim, no preview grant.**
- **before_run**: none.
- **before_remove**: trash copy to `~/.aiur/trash/open-game-maker/`.

Core workers install dependencies themselves inside the sandbox. That works because the workspace and
`~/.local/share/pnpm/store` (the real store is `.../store/v10`) are writable roots.

`~/games/open-game-maker-2000/.aiur/prewarm` exists but is disabled.

## 2. Sandbox and permission differences

aiur starts Codex as `codex app-server` with `CODEX_HOME=~/.aiur/accounts/codex/gamebuilder` (model `gpt-6.1-terra`,
effort `medium` from its `config.toml`). Settings are `approval_policy: never`, `thread_sandbox: workspace-write` and
`turn_sandbox_policy: {type: workspaceWrite, networkAccess: true, writableRoots: [...]}`. Writable roots:

| Root | og | core |
|---|---|---|
| `~/.aiur/workspaces`, `~/.aiur/w`, `~/.local/share/pnpm/store`, `/tmp` | yes | yes |
| `assets-local/{sets,experiments,review}` | yes | yes |
| `/run/user/<uid>/ogm-verify` | yes | yes |
| `~/ogm-stack/apps/web/node_modules/.vite-temp` | yes | no |
| `~/.aiur/accounts/codex/gamebuilder` | yes | no |
| `~/.local/share/ogm/data/blobs` | yes | no |
| `~/.local/state/mise` | no | yes |
| `assets-local/{packs,inbox}`, `packs/angais-pixel-art-atlas`, `packs/limezu-modern-farm` | no | yes |

Sources: `~/games/open-games/.aiur/config:142-161` and `~/games/open-game-maker-2000/.aiur/config:148-167`.
`assets-local` in a workspace is a symlink into `~/games/open-game-maker-2000/assets-local`, so writes outside those
subfolders fail with EROFS.

What follows for a hand-run Codex worker:
- **Map the policy to `codex exec`:** `-C <ws> -s workspace-write --add-dir <each root>`, plus
  `-c sandbox_workspace_write.network_access=true`, with `CODEX_HOME=~/.aiur/accounts/codex/gamebuilder`. All of these
  appear in `codex exec --help` (0.175.0). The exact invocation belongs in `aiur-codex-worker.md`.
- **EROFS and pnpm.** CLAUDE.md says that "a re-dispatched workspace can come back without `node_modules` and workers
  can't install (EROFS): run `pnpm install --frozen-lockfile` … on the host". Today the store is a writable root,
  which is why core workers can install. But og after_create swallows install failures, `ws-deps-fresh.sh` and
  `gm-latest-shim.sh` both no-op without `node_modules`, and the shared asset paths are read-only. So the recipe
  installs on the host whenever `pnpm-lock.yaml` exists and `node_modules` does not.
- **`/run/user/<uid>/ogm-verify`** holds the `gm` verify slot locks (`slot-0.lock`, `slot-1.lock`; gm-cli
  `src/commands/design/parity.ts:110-119`). It sits on a tmpfs: after a reboot it is gone until something recreates
  it, so the recipe runs `mkdir -p` on it.
- **Not reproduced by hand**:
  - `.aiur-runtime` (aiur's gh guard with the App token, the GitHub budget socket, build-gate wrappers, TMPDIR scratch,
    the MCP socket) and the agent env from `agent_environment/workspace_env.ex:26-95`.
  - The effect: a hand-run worker uses the host's `gh` login and `git` identity, has no build-gate throttling and no
    aiur MCP tools, and uses the shared `/tmp`. Give each worker its own TMPDIR, for example `<ws>/.aiur-runtime/tmp`,
    which is already excluded.
  - Reused workspaces still contain all of `.aiur-runtime`. Only new ones lack it; the recipe copies the skills and
    git hooks from a sibling and skips the rest.

## 3. Existing workspaces (checked 2026-12-09 ~07:20Z)

| Ticket | Workspace | State | Verdict |
|---|---|---|---|
| og 1520 (Blobs anime look, open, paused) | `open-games/1520` | `aiur/1520`, clean, HEAD b217c950 = the base it was cloned from on 12-07 22:42; **188 commits behind main**; no remote branch, no PR, no own commits; never worked (aiur's skill preload paused it 23 h). | Reusable: fast-forward to `origin/main` (the recipe does). |
| og 1567 (Blobs characters in combos, open, paused) | `open-games/1567` | `aiur/1567`, clean, **10 commits behind its own PR head** (#1574, `4bfb06ad`, pushed from elsewhere); the PR is 11 ahead of main and 12 behind it. | Reusable after `--ff-only` to the PR head (the recipe does). |
| og 1530 (Goblin Cellar 3-floor run, open) | `open-games/1530` | `aiur/1530`, cloned 12-08 21:43, 12 behind main, no remote branch or PR; **untracked WIP `games/goblin-cellar/tests/full-run.test.ts`**. | Reusable; keep the WIP. A fast-forward to main is safe because the file is untracked. |
| og 1576 (victory music rights) | `open-games/1576` | Issue **CLOSED / `agent:done`**; workspace == `origin/aiur/1576`, 27 behind main. | Stale: don't drive it. Leave it for `ogm-purge` (a closed-ticket workspace older than 3 days). |
| core 2155 (one menu family) | `open-game-maker/2155` | `aiur/2155`, **17 commits behind PR #2170's head `a25e94e9`**, which another worktree pushed (`Merge … into wt-2155`, 12-08 22:45); one uncommitted tracked edit (`apps/web/e2e/auth-system.spec.ts`, +1 line); `.gm/context` absent (core has no preview hook). | Superseded: the live work is in another worktree. Fast-forward only if that edit doesn't collide; the recipe refuses otherwise. Confirm who owns #2170 first. |
| core 2041 (settings redesign) | `open-game-maker/2041` | `aiur/2041` == PR #2188 head `f0509250` (35 ahead of main, 14 behind); one uncommitted tracked edit (`PlatformHud.controls.test.tsx`). | Reusable as is. The dirty edit is the last worker's WIP, so keep it. |

Common to the og workspaces:
- `assets-local` symlinks are correct.
- `gm` is already shimmed to ogm-stack.
- `node_modules` lock stamps match.
- `.claude/skills/.tree` is current (`139fe642`) on 1530 and 1576 but stale (`de0f3ec1`) on 1520 and 1567. before_run
  refreshes it.
- `.codex/skills` holds 86 relative links and `.git/hooks/{pre-push,commit-msg}` are installed.
- None has `.claude/.aiur-workspace-ready`: it is written only for non-checkout bootstraps (`provisioner.ex:219-221`).

## 4. Recipe: `prepare-workspace <og|core> <ticket>`

This follows aiur's order: reuse or create (after_create in a stage, then promote), aiur's support files for a new
workspace, branch sync, then before_run. It runs the repo's *live* hook text from the hooks file, so later hook edits
apply automatically.

The branch sync is **the one step aiur does not do** on reuse. It is non-destructive: it only checks out a branch when
there are no tracked changes, and only fast-forwards; anything else is refused loudly. Log markers: the last line is
`exit=<n> prepare-workspace <kind> <ticket>`.

```bash
#!/usr/bin/env bash
# prepare-workspace <og|core> <ticket>: reproduce aiur's ticket workspace (reuse or create), sync the ticket branch,
# run the repo's hooks in aiur's order and env. Exit codes: 2 usage, 3 ambiguous dir, 4 after_create failed,
# 5 branch switch refused (tracked changes), 6 diverged from the pushed branch, 7 before_run failed.
set -uo pipefail
kind=${1:-} n=${2:-}
case $kind in
  og)   repo=its-everdred/open-games;      cfg=$HOME/games/open-games/.aiur ;;
  core) repo=its-everdred/open-game-maker; cfg=$HOME/games/open-game-maker-2000/.aiur ;;
  *) echo "usage: prepare-workspace <og|core> <ticket>" >&2; exit 2 ;;
esac
[[ $n =~ ^[1-9][0-9]*$ ]] || { echo "bad ticket: $n" >&2; exit 2; }
W=$HOME/.aiur/w/$repo/$n
done_() { echo "exit=$1 prepare-workspace $kind $n"; exit "$1"; }

hook() { python3 -c 'import sys,yaml; d=yaml.safe_load(open(sys.argv[1])) or {}; v=d.get(sys.argv[2]); print(v if v is not None else "", end="")' "$cfg/hooks" "$1"; }
tmo=$(( $(hook timeout_ms | sed 's/[^0-9].*//;s/^$/600000/') / 1000 ))   # aiur default 600000 ms

# Hook env = aiur hooks.ex:364-402 (+ AIUR_AGENT_WORKSPACE per run); Erlang vars scrubbed (hooks.ex:102-113).
unset ERL_AFLAGS ERL_FLAGS RELEASE_NODE RELEASE_COOKIE RELEASE_NAME
export THIS_REPOSITORY_URL=https://github.com/$repo.git THIS_BASE_BRANCH=main \
       AIUR_REPO_STATE_PATH=$HOME/.aiur/repo/$repo AIUR_TICKET_BRANCH=aiur/$n \
       AIUR_HOOK_TICKET_IDENTIFIER=$n AIUR_HOOK_TICKET_ID=$n \
       AIUR_GIT_NAME="$(git config --global user.name)" AIUR_GIT_EMAIL="$(git config --global user.email)"

run_hook() {  # <hook name> <cwd>; same shell (bash, build gate on), cwd and timeout as aiur
  local cmd; cmd=$(hook "$1"); [ -n "$cmd" ] || { echo "hook $1: none"; return 0; }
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
else
  mkdir -p "$(dirname "$W")"
  stage_root=$(dirname "$W")/.$n.manual-stage-$$; stage=$stage_root/$n
  rm -rf "$stage_root"; mkdir -p "$stage"
  if ! run_hook after_create "$stage"; then rm -rf "$stage_root"; done_ 4; fi
  rmdir "$W" 2>/dev/null; mv "$stage" "$W" && rmdir "$stage_root" || done_ 4
  created=1
fi
cd "$W" || done_ 4

# 2. aiur's own support for a NEW workspace (agent_support.ex:9-40): aiur/ce skills + .codex links, attribution
#    git hooks, excludes. Copied from the newest sibling workspace; .aiur-runtime (App gh, build gate) is not reproduced.
if [ $created = 1 ]; then
  sib=$(ls -td "$HOME/.aiur/w/$repo"/[0-9]*/.codex/skills 2>/dev/null | grep -v "/$n/" | head -1); sib=${sib%/.codex/skills}
  if [ -n "$sib" ]; then
    for l in "$sib"/.codex/skills/*; do s=$(basename "$l"); [ -e ".claude/skills/$s" ] || cp -a "$sib/.claude/skills/$s" .claude/skills/ 2>/dev/null; done
    mkdir -p .codex/skills
    for d in .claude/skills/*/; do s=$(basename "$d"); [ -f "$d/SKILL.md" ] && ln -sfn "../../.claude/skills/$s" ".codex/skills/$s"; done
    for h in pre-push commit-msg; do [ -f "$sib/.git/hooks/$h" ] && cp -n "$sib/.git/hooks/$h" .git/hooks/; done
  else echo "warn: no sibling workspace to copy aiur skills/git hooks from"; fi
  printf '%s\n' logs/ .aiur-runtime/ /.claude/skills/ /.codex/skills/ /.agents/skills/ .claude/settings.local.json >> .git/info/exclude
  mkdir -p .aiur-runtime/tmp
fi

# 3. Branch sync (aiur does NOT do this on reuse). Choice mirrors provisioner.ex:46-66:
#    current ticket branch > open PR's ticket branch > aiur/<n>. Fast-forward only; never discard.
git fetch -q origin main || done_ 6
cur=$(git symbolic-ref -q --short HEAD || true)
pr=$(gh pr list -R "$repo" --state open --limit 300 --json number,headRefName \
      -q ".[] | select(.headRefName | test(\"^aiur/$n(-|\$)\")) | \"\(.number) \(.headRefName)\"" | head -1)
if [[ $cur =~ ^aiur/$n(-|$) ]]; then B=$cur; elif [ -n "$pr" ]; then B=${pr#* }; else B=aiur/$n; fi
[ -n "$pr" ] && [ "${pr#* }" != "$B" ] && echo "warn: workspace branch $B but PR #${pr%% *} is on ${pr#* }"
remote=; git fetch -q origin "$B" 2>/dev/null && remote=$(git rev-parse FETCH_HEAD)
tracked_dirty=$(git status --porcelain --untracked-files=no | wc -l)
if [ "$cur" != "$B" ]; then
  [ "$tracked_dirty" = 0 ] || { echo "refuse: on '${cur:-detached}' with tracked changes, want $B"; done_ 5; }
  git checkout -q -B "$B" "${remote:-origin/main}" || done_ 5          # = checkout.ex:86-100 / hook's origin/main
elif [ -n "$remote" ]; then
  if   git merge-base --is-ancestor HEAD "$remote"; then git merge -q --ff-only "$remote" || done_ 6
  elif git merge-base --is-ancestor "$remote" HEAD; then echo "note: $(git rev-list --count "$remote"..HEAD) unpushed local commit(s) kept"
  else echo "refuse: $B diverged from origin (local/remote $(git rev-list --left-right --count HEAD..."$remote"))"; done_ 6; fi
elif git merge-base --is-ancestor HEAD origin/main; then git merge -q --ff-only origin/main || done_ 6   # unpushed, no own commits
fi

# 4. Host-side deps (EROFS note): og after_create swallows install failures; core never installs.
if [ -f pnpm-lock.yaml ] && [ ! -d node_modules ]; then
  CI=true pnpm install --offline --frozen-lockfile >/dev/null 2>&1 || CI=true pnpm install --frozen-lockfile || echo "warn: pnpm install failed"
fi
mkdir -p "/run/user/$(id -u)/ogm-verify"

# 5. before_run, every time (refresh.ex:211-221). og: deps-fresh, skills recopy, gm shim, preview grant. core: none.
run_hook before_run "$W" || done_ 7

echo "workspace=$W branch=$(git symbolic-ref -q --short HEAD) head=$(git rev-parse --short HEAD) pr=${pr:-none} tracked_dirty=$(git status --porcelain --untracked-files=no | wc -l) untracked=$(git status --porcelain | grep -c '^??')"
done_ 0
```

Notes on the recipe:
- **Not a dry run.** after_create clones and installs (og: about 3 minutes from the hardlinked clone). Run it as a
  background job, or under `systemd-run --user --slice=ogm-games.slice` to stay within the host caps, and wait on the
  `exit=` marker.
- **Expected results on the live set:**
  - 1520 and 1530: reuse, then fast-forward to main.
  - 1567: reuse, then fast-forward to the #1574 head.
  - 2041: reuse, no change.
  - 2155: fast-forward to the #2170 head if its one-line edit doesn't conflict, else exit 6.
  - 1576: closed; don't run it.
- **Core after_create network-clones and branches from `origin/main`.** For a core ticket that already has a pushed
  `aiur/<n>` but no workspace, step 3 then sees `cur == B` with a remote that is not an ancestor. It refuses with
  exit 6 instead of silently forking. Fix it by hand with `git checkout -B aiur/<n> FETCH_HEAD` before any commit, or
  later by aligning the core hook with og's resume line.
- **Using `AIUR_HOOK_TICKET_ID=<n>`** differs from aiur, which passes the tracker id. No hook reads it.
