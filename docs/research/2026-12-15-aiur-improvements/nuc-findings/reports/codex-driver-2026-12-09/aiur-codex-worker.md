# What an aiur Codex worker gets (spike, 2026-12-09)

Goal: the Executor drives Codex workers on tickets by hand while both NUC aiur daemons are paused, and each worker must get
what an aiur Codex worker gets.

**Source revision.** The running release is `~/.aiur/ogm-release` with `AIUR_BUILD_STAMP source_sha=b647ed64a8`
(built 2026-12-06 19:49Z). `~/github/aiur` is checked out at `0f692a45b0` (Oct 31) and is stale, so don't read it.
All citations below are `path:line` at **b647ed64a8**. Read them with
`git -C ~/.aiur/ogm-release-src show b647ed64a8:<path>`; that worktree's HEAD has moved on to 6f22f67646.

Live evidence: Codex rollout for open-games #1501 (2026-12-06 05:44, `~/.aiur/accounts/codex/gamebuilder/sessions/2026/12/06/rollout-2026-12-06T05-44-44-01a24b99-886b-78e2-8860-ca9bd6e1972c.jsonl`).
OG #1567 has **no Codex rollout**. It ran under `claude:sonnet`, which open-games has put first in `agent.priority` since
Kevin's 2026-12-08 call.

---

## 1. Invocation

### Process

- aiur uses **`codex app-server`, not `codex exec`.** The command comes from config `agent.codex.command`, whose default
  is `codex app-server` (`src/lib/aiur/config/schema/codex.ex:34`, `src/lib/aiur/codex/config.ex:10`). Both live configs
  set it explicitly.
- aiur appends overrides to that command (`src/lib/aiur/codex/app_server_port.ex:248-265`):
  - `--config 'model="<m>"'` when a model is resolved.
  - `--config 'model_reasoning_effort="<e>"'` when an effort is resolved.
  - `--config features.default_mode_request_user_input=true` only when `decisions.native_capture` is on (it is off here).
  - With no label override nothing is appended, so CODEX_HOME's `config.toml` decides the model and effort.
- Spawn (`src/lib/aiur/app_server/adapter.ex:242-276`):
  - `bash -c "<scrubbed: provider-auth prefix + command>"`
  - `cd:` the workspace
  - env = `AgentEnvironment.workspace_env(ws)` plus the provider env
  - The BEAM port gives the process its own process group. When `agent.relay` is on it goes through a RelayPort
    instead (`adapter.ex:225-240`).
- `CODEX_HOME` comes from the account shim: `profile_env(dir) -> [{"CODEX_HOME", dir}]`
  (`src/lib/aiur/accounts/shims/codex.ex:6`, added in `src/lib/aiur/agent_runner/session_options.ex:83,114`).
  - Account `gamebuilder` maps to `CODEX_HOME=/home/orangekid/.aiur/accounts/codex/gamebuilder`.
  - Rollouts land in `$CODEX_HOME/sessions/YYYY/MM/DD/`.
- Binary: `/home/orangekid/.nvm/versions/node/v24.14.0/bin/codex`, now `codex-cli 0.175.0`. The #1501 rollout recorded
  `cli_version 0.174.0`.

### JSON-RPC over stdio (`src/lib/aiur/codex/frames.ex`, `src/lib/aiur/app_server/messages.ex:80-100`)

1. `initialize` with `{"capabilities":{"experimentalApi":true},"clientInfo":{"name":"aiur-orchestrator","title":"Aiur Orchestrator","version":…}}`, then the `initialized` notification.
2. The session opens one of two ways:
   - New session, `thread/start` (id 2, `frames.ex:54-66`):
     `{"approvalPolicy":"never","sandbox":"workspace-write","cwd":<ws>,"dynamicTools":Catalog.specs()}`
   - Resume, `thread/resume` (`frames.ex:68-88`):
     `{"threadId":<id>,"approvalPolicy","sandbox","cwd", "model"?, "config":{"model_reasoning_effort":<e>}?}`
     If the resume fails or returns a different id, it falls back to a clean `thread/start` (`src/lib/aiur/codex/handshake.ex:67-71`).
3. Each turn is a `turn/start` (id 3, `frames.ex:90-113`):

   ```json
   {"threadId": "…",
    "input": [{"type": "text", "text": "<prompt>"}],
    "cwd": "<ws>",
    "title": "<identifier>: <title>",
    "approvalPolicy": "never",
    "sandboxPolicy": "<turn_sandbox_policy>"}
   ```

   - It is merged with `TurnOverrides.params`: `effort` and `model` from ticket labels (`src/lib/aiur/codex/turn_overrides.ex:18-22`).
   - A `model:<effort>` label wins over complexity routing (`src/lib/aiur/coding_agent/routing.ex:262-287`).
4. Mid-turn operator messages go through `turn/steer` (`frames.ex:115-126`).
5. The liveness probe calls `account/rateLimits/read` (id 6) about every 60 s.

### Codex settings

**CODEX_HOME config.toml** (`~/.aiur/accounts/codex/gamebuilder/config.toml`):

- `model = "gpt-6.1-terra"` and `model_reasoning_effort = "medium"`. The #1501 turn_context confirms both:
  `model gpt-6.1-terra, effort medium, summary none`.
- `[features] image_generation = false`.
- `[shell_environment_policy.set]` sets these:
  - `DO_NOT_TRACK=1`
  - `IMPECCABLE_NO_TELEMETRY=1`
  - `IMPECCABLE_NO_UPDATE_CHECK=1`
  - `IMPECCABLE_UPDATE_HOST=http://127.0.0.1:9`
  - `IMPECCABLE_ACCOUNT_URL=http://127.0.0.1:9`
  - `IMPECCABLE_BIN=…/0.1.25/impeccable`
- Plus a list of `projects.* trust_level`.
- A hand driver that uses the same CODEX_HOME inherits all of this automatically.

**`.aiur/config` `agent.codex`** (open-games lines 142-161, OGM lines 148-169):

- `approval_policy: never`
- `thread_sandbox: workspace-write`
- `read_timeout_ms: 10000`
- `turn_sandbox_policy: {type: workspaceWrite, networkAccess: true, writableRoots: [...]}`

**writableRoots**

| open-games | open-game-maker (core) |
|---|---|
| `~/.aiur/workspaces` | `~/.aiur/workspaces` |
| `~/.aiur/w` | `~/.aiur/w` |
| `~/.local/share/pnpm/store` | `~/.local/share/pnpm/store` |
| `~/ogm-stack/apps/web/node_modules/.vite-temp` | `~/.local/state/mise` |
| `~/.aiur/accounts/codex/gamebuilder` | `/tmp` |
| `~/.local/share/ogm/data/blobs` | `assets-local/{sets,experiments,review,packs,inbox}` |
| `assets-local/experiments` | `assets-local/packs/angais-pixel-art-atlas` |
| `/tmp` | `assets-local/packs/limezu-modern-farm` |
| `assets-local/{sets,review}` | `/run/user/1001/ogm-verify` |
| `/run/user/1001/ogm-verify` | |

`assets-local` means `/home/orangekid/games/open-game-maker-2000/assets-local`.

**Roots aiur adds itself.** The #1501 turn_context shows these after the configured roots
(`src/lib/aiur/config/codex_sandbox_policy.ex:300-335`, `src/lib/aiur/config/codex_runtime.ex:32`):

- the workspace
- `<ws>/.git`, `<ws>/.agents`, `<ws>/.codex`
- `~/.aiur/repo/its-everdred/<repo>/.aiur-hex`, `.aiur-mix`, `.aiur-npm-cache`
- `~/.aiur/github-budget`
- `~/.aiur/build-gate`
- tmpdir and `/tmp` (`exclude_tmpdir_env_var:false`, `exclude_slash_tmp:false`)

These read-only carve-outs stay protected under each root: `.git`, `.agents`, `.codex`, `.aws`.

### Worker environment (`src/lib/aiur/agent_environment/workspace_env.ex:26-99`)

**Set:**

- `PATH=<ws>/.aiur-runtime/bin:$PATH`. This holds the governed `gh`, `git`, `aiur` and `aiur-github-budget` wrappers
  (`src/lib/aiur/agent_environment/github_path.ex:7-14`, `src/lib/aiur/agent_github_guard.ex:18-23`).
- `TMPDIR`, `TMP` and `TEMP` set to the workspace scratch dir under `.aiur-runtime/tmp`, plus `TMPPREFIX`.
- `AIUR_BASE_BRANCH=main`
- `AIUR_AGENT_WORKSPACE=<ws>`
- `AIUR_REPO_STATE_PATH`
- `AIUR_REAL_GIT`
- `MISE_TRUSTED_CONFIG_PATHS=<ws>`
- `HEX_HOME` and `MIX_HOME`
- `npm_config_cache`
- `AIUR_CLAUDE_USAGE_TTL_MS`
- the MCP socket env, for the dynamic tools
- git identity env
- the build-gate `BASH_ENV` hook and `AIUR_BUILD_GATE_BIN`

**Unset:** every provider key (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, …), GitHub App credentials, and GitHub tokens
(`Names.github_credential()`, so `GH_TOKEN` and `GITHUB_TOKEN`), plus Erlang distribution variables.

**How `gh` gets a credential.** The guard `gh` reads a machine-user credential file that the daemon writes
(`src/lib/aiur/github/access/wrapper_token.ex:13`, filename `agent-token`). This is publication mode `agent`, the
default (`src/lib/aiur/config/schema/tracker.ex:66-69`); neither live config sets `publication`.

### Workspace and cwd

- The cwd is `~/.aiur/w/its-everdred/<repo>/<n>`. The repo dir is `open-games` or `open-game-maker`. The core daemon's
  workspaces live at `~/.aiur/w/its-everdred/open-game-maker/<n>`.
- The branch is `aiur/<n>` (legacy) or `aiur/<n>-<slug>`.
- The workspace is prepared by `.aiur/hooks`, which a hand driver must run itself:
  - `after_create`: hardlinked local clone, branch checkout, `pnpm install`, then `materialize-workspace.sh`,
    `gm-latest-shim.sh` and `repository-hook.ts create`.
  - `before_run`: `ws-deps-fresh.sh`, then re-copy `.claude/skills` when the `ogm-stack` skills tree changed, then
    `gm-latest-shim.sh` and the preview grant.

---

## 2. Prompt

The first turn is assembled by `TurnPrompt.build_turn_prompt(issue, opts, 1, max)`
(`src/lib/aiur/agent_runner/turn_prompt.ex:16-51`). It picks a mode (`turn_prompt.ex:202-210`):

- **`:cold`:** new ticket. The body is `PromptBuilder.build_prompt`.
- **`:continuation`:** a fresh thread, but the ticket is in `rework` or has prior work. The body is the skills block,
  then a "Continuation guidance (this issue is in rework | continues prior work)" block, then the rework findings, then
  the full cold prompt (`turn_prompt.ex:281-298`).
- **`:resumed`:** `thread/resume` reattached the old thread. The body is only a skills *pointer* plus "Continuation
  guidance (session resumed after an aiur restart)" (`turn_prompt.ex:257-272`).

All three modes are wrapped in the same blocks, in this order:

1. private-conversation guidance
2. pending Command overrides
3. the mode body
4. fast-lane text
5. `## Answered decisions`
6. base-merge-conflict note (from `logs/before-run-merge-conflict.md`)
7. stopped-session note
8. queued async operator messages
9. `## Existing Agent Workpad`, in `publication: daemon` mode only, so not here
10. `## Overlapping work` evidence

The cold prompt (`src/lib/aiur/prompt_builder.ex:37-71`) concatenates:

1. `src/prompts/shared-agent-instructions.md`. In `agent` publication mode its `<!-- publication:N -->` sections are
   kept as written.
2. The skills block (`src/lib/aiur/agent_skills/preload/prompt.ex:60-110`):
   - `## Skills for this ticket` → `### Mapped skills (load first)` → one `#### \`<skill>\` — mapped by label:<label>`
     entry per mapped skill, carrying its **full SKILL.md text**.
   - `### Other installed skills (load on demand)` lists name, reason and path for the rest.
   - Skills come from `agent.skills.by_label` in `.aiur/config` (open-games lines ~70-99).
   - `strict: true` pauses the ticket when a mapped skill is missing from the workspace.
   - `preload_max_bytes` is 163840 on open-games.
   - Skills resolve from the workspace's installed skills (`.agents/skills`, `.claude/skills`) by
     `Preload.resolve(issue, workspace)` (`src/lib/aiur/agent_skills/preload.ex:96,205,252`).
3. `## Authoritative integration branch` (`prompt_builder.ex:157`).
4. Optimistic-start block.
5. Merge policy: `## Local tests policy` and `## Agent review` (`MergePolicyPrompt`).
6. A `## Ticket context` fallback.
7. The rendered `.aiur/prompt.md`. This is a Solid (Liquid) template with strict variables
   (`prompt_builder.ex:13,45-55`). The only variables used by both repos' prompt.md are `{{ issue.identifier }}`,
   `{{ issue.title }}`, `{{ issue.url }}`, `{{ issue.state }}`, `{{ issue.labels }}` and `{{ issue.description }}`.
   - `title` and `description` are wrapped as `<external-content source="github" author="<creator>">…`
     (`prompt_builder.ex:133-141`).
   - `description` is the **issue body only**: comments are not inlined. The worker reads comments with `gh` itself;
     the rework prompt tells it to read "the latest Executor rework comment".
8. The `agent.complexity_prompts[level]` suffix.

The **aiur-agent skill** is not inlined unless a label maps it. It is installed in the workspace (`.agents/skills/aiur-agent`
and `.claude/skills/aiur-agent`), and the shared instructions say "Load the `aiur-agent` skill before …".

### What Codex itself adds (#1501 rollout)

Codex adds four `developer` messages before aiur's text:

- its base instructions (21 KB)
- `<skills_instructions>`, Codex's own skill index of the workspace (45 KB)
- `<multi_agent_role>`
- `<multi_agent_mode>`

It then adds a `user` `<environment_context>` (cwd, shell, date, `timezone` America/Los_Angeles, and the full
permission profile). AGENTS.md is not in that message.

### First aiur user message for #1501 (163,728 chars), headings in order

- `## Manual-only acceptance checks`
- `## Shared Agent Instructions` (Decision authority … Never generate real CPU load)
- `## Skills for this ticket`
  - `### Mapped skills (load first)`: `gm-core`, `gm-design-review` (label:game:blobs); `gm-design-loop`, `impeccable`,
    `gm-ui-hud`, `gm-input`, `gm-verify` (label:role:ui); `gm-design-implement` (label:role:design)
  - `### Other installed skills (load on demand)`
- `## Authoritative integration branch`
- `## Local tests policy`
- `## Agent review`
- `<external-content source="github" author="its-everdred">` issue body: `## Task`, `## Fixed inputs`, `## Score`, `## Rules`
- the rest of prompt.md, including "The board…" and "Approved looks don't drift"
- `## Overlapping work`, with `<external-content … author="overlap evidence">` JSON lines

### Continuation turns within one run (`turn_prompt.ex:53-77`)

- They use the **same thread**: a new `turn/start` with only "Continuation guidance: … continuation turn #N of M …",
  plus newly mapped skills, overrides and async messages.
- The original prompt is not repeated.
- A no-op bullet is added after turns that changed nothing (`turn_prompt.ex:177-191`).

### Across runs or dispatches

- The daemon keeps the thread id in `~/.config/aiur/<instance>/<repo>/session-handles/` and calls `thread/resume`
  (`:resumed` mode).
- The `codex exec` equivalent is `codex exec resume <thread_id> "<continuation text>"`.

---

## 3. GitHub responsibilities

The worker does these through the guarded `gh`/`git` on PATH and aiur's dynamic tools:

- **Branch and PR:**
  - pushes its checked-out branch
  - runs `gh pr create --draft` (aiur-agent `dev-loop.md:22`)
  - keeps the body to `.github/pull_request_template.md` with `## Local tests`
  - when done, runs `gh pr ready` (shared instructions lines 60-80) and verifies the PR is no longer a draft
- **Workpad:** one issue comment titled `## Agent Workpad`, updated in place (template in aiur-agent
  `turn-workflow.md:231-260`):
  - a `<host>:<abs-workdir>@<sha>` code block
  - `### Plan`, `### Validation`, `### Handoff` (Phase / Decisions / Completed validation / Next steps), `### Final Notes`
  - OG prompt.md adds conventions inside it: `Executor: …` asks and `Needs Kevin:`.
- **State labels:** **only** through the dynamic tool `aiur_set_ticket_state({"state":…})`, never `gh issue edit`
  (shared instructions lines 191-200, aiur-agent `SKILL.md:51-55`).
  - Flow: `agent:in-progress` → (PR ready) `agent:ci-wait` → `agent:human-review`. `rework` is aiur's.
- **Other dynamic tools.** The #1501 `session_meta.dynamic_tools` lists:
  - `aiur_set_ticket_state`, `aiur_finish_no_change`
  - `emit_alert`, `emit_event`
  - `aiur_subscribe`, `aiur_unsubscribe`, `aiur_declare_blocker`, `aiur_unblock`
  - `aiur_reply_review_thread`, `aiur_resolve_review_thread`
  - `aiur_set_lane`, `aiur_set_epic`, `aiur_feature`
  - `aiur_read_messages`, `aiur_history_export`, `aiur_ticket_follow_up`
  - `linear_graphql`

  The daemon serves them (thread/start `dynamicTools`, `frames.ex:63`). **A hand-driven app-server or `codex exec`
  worker has none of them**, so the prompt must tell it to move labels with `gh issue edit` (or leave that to the
  Executor) and to drop emit/subscribe calls.
- **Done by the daemon, not the worker:**
  - claim and dispatch
  - workspace hooks
  - CI polling: `ci-wait` → `in-progress`/`human-review` (`src/lib/aiur/orchestrator/ci_lifecycle/outcome/apply.ex:34`)
  - the agent review (`merge_policy.review_policy.reviewer: agent`)
  - rework findings in the prompt (`ReworkFindings`)
  - landing and merge, done here by host-steps/og-batch
  - relabel on pause or turn-limit, and the no-op stop
  - the GitHub API budget broker (`aiur-github-budget`)

---

## 4. Turn limits and done

**A turn ends** when Codex sends its turn-complete notification.

**Turn backstops:**

- `agent.turn_timeout_ms`: default 3,600,000 (`src/lib/aiur/config/schema/agent.ex:210-211`); not set in either config.
- `agent.stall_timeout_ms`: 1,200,000 in both configs (watchdog; default 3,600,000, `agent.ex:212-213`).
- `agent.codex.read_timeout_ms`: 10000.

**Per-run turn cap** (`src/lib/aiur/agent_runner/turn_budget.ex:10-17`):

- `agent.max_turns_by_complexity` applies when the ticket has a `complexity:N` label:
  `{1:4, 2:8, 3:12}`.
- Otherwise the flat `agent.max_turns: 12` applies.
- Reaching the cap with the issue still active returns control to the orchestrator, which re-dispatches
  (`src/lib/aiur/agent_runner/turn_completion.ex:63-72`).

**`max_agent_duration_minutes: 0`** disables the cap in both configs (`agent.ex:215-216`; the default is 60).

**Dispatch caps:** `max_dispatches_per_ticket` is 400 on open-games and 80 on core.

**No-op stop:** consecutive turns with no commit, push, tree change or label change end the run
(`turn_completion.ex:96-130`, `turn_prompt.ex:177-191`).

**"Done" detection:** after every turn the daemon re-reads the issue (`src/lib/aiur/agent_runner/turn_loop.ex:449-487`).

- It continues only while the state is in `tracker.active_states`: `todo`, `in-progress`, `rework`, `merging`.
- It stops when the issue is paused or held by a declared dependency.
- When the worker moves the ticket to `ci-wait` or `human-review`, or it closes, the run is `:done` and `Handoff.run`
  fires (`turn_completion.ex:74-78`).
- So "done" means the worker's own state move, normally after `gh pr ready`, not "PR opened".

---

## What a hand driver must do to match

**Option A, exact parity (preferred).** Spawn `codex app-server` and speak the same JSON-RPC.

- Spawn: `bash -c` with `cd <ws>`, `CODEX_HOME=~/.aiur/accounts/codex/gamebuilder`, and the env above.
- At minimum set `PATH` with the guard bin or a plain `gh`, `TMPDIR`, `AIUR_BASE_BRANCH=main` and
  `AIUR_AGENT_WORKSPACE`.
- Send `initialize`.
- Send `thread/start` with `{approvalPolicy:"never", sandbox:"workspace-write", cwd}`, without dynamicTools.
- Send each turn as `turn/start` with `sandboxPolicy = {type:"workspaceWrite", writableRoots:[configured + aiur-added], networkAccess:true}`,
  plus `effort` and `model` when a `model:<effort>` label exists.
- Store the thread id and later `thread/resume` it.

**Option B, `codex exec`.** Approximate:

```
CODEX_HOME=~/.aiur/accounts/codex/gamebuilder codex exec --json -C <ws> -s workspace-write \
  -c approval_policy='"never"' -c sandbox_workspace_write.network_access=true \
  -c 'sandbox_workspace_write.writable_roots=[…]' [-c model_reasoning_effort='"<e>"'] - < prompt.txt
```

- Continue with `codex exec resume <thread_id> -` and the continuation text.
- Under the same CODEX_HOME the config.toml model, effort, features and shell env carry over.

**Prompt.** Rebuild it as:

- the shared instructions (`git show b647ed64a8:src/prompts/shared-agent-instructions.md`)
- the skills block: full SKILL.md of every `by_label` match from the workspace's `.claude/skills` and `.agents/skills`
- the integration-branch, local-tests and agent-review sections
- the rendered `.aiur/prompt.md` with `<external-content>`-wrapped title and body

Then add a short driver note: no `aiur_*`/`emit_*` tools exist, so set labels with `gh issue edit` or leave them to the
Executor. The simplest way to get aiur's exact rendering is to copy the first `user` message out of a recent rollout for
the same repo and swap the ticket-specific sections.

**Before the first turn:** run the repo's `.aiur/hooks` `after_create` and `before_run` in the workspace.
