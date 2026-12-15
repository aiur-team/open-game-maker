# Research brief v2: make aiur stable and modular enough to come back (2026-12-15)

> Exhibit scripts named below are in `exhibits/` beside this file; NUC findings not covered here are in `nuc-findings/`; artifact URLs in `artifact-locations.md`.

You are researching how to improve aiur, the agent-fleet runner in the aiur-team/aiur repo. aiur dispatches Codex and Claude workers onto GitHub tickets and moves each ticket through a label state machine (`agent:todo`, `agent:in-progress`, `agent:ci-wait`, `agent:error` and so on).

## Why this research exists
- Kevin has stopped aiur on the NUC host for now. His words: "It's still not stable enough."
- Work now runs without the daemon, through a hand-built driver (`codex-launch.sh`, described below).
- The goal of this research is to make aiur stable and modular, so that it can come back.
- Two inputs feed this brief:
  - The Executor's first-hand account of running two aiur daemons on 2026-12-15 (9 problems).
  - A survey of the 1,078 temporary workaround scripts that earlier operator agents wrote on the NUC between about 12-01 and 12-15. Each script is a place where aiur did not do something an operator needed.
- The aiur build the NUC ran is main at f27f959aa6 (2026-12-13). Check every claim below against current main.

## What to deliver
1. **For directive 1 (the standalone runner):** a map of the current coupling, a proposed seam and API, a migration path, and a list of aiur issues to file.
2. **For each of the 10 feature candidates:** whether current main already covers it (with file paths), the smallest change that closes the gap, a test that would have caught the failure, and the aiur issue it belongs to (existing or new).
3. **A ranked list** across all of them, ordered by how much each one blocks aiur's return. Put fleet-stopping failures first.
4. **The state graph** asked for in "Cross-cutting questions".

Write findings as a document in the aiur repo's research or docs area, and file issues through the normal flow (see Constraints).

---

## Directive 1 (primary): one model driving another must be a standalone component

Kevin: "make the ability for one model to drive another more of an individual component than it may already be. That way the state machine is not a required dependency for you to run aiur."

This is the first and most important part of the research.

### The goal
Build a standalone agent runner: a library plus a CLI that works with no daemon, no ticket and no label state machine.
- It takes a prompt, a workspace, a backend (Codex or Claude) with a model and effort, resource caps and a sandbox.
- It returns a durable run record: a terminal exit marker, an event stream and the final message.
- The ticket state machine, dispatch and the merge lane become optional layers on top of it. The ticket runner becomes one client of the runner, not its owner.

### The prior art: what already runs without aiur
When the daemons were paused on 12-09, the Executor rebuilt aiur's worker contract by hand. Those scripts ran **169 runs on 110 tickets between Dec 10 and Dec 13**, with no daemon. That proves four things:
- The worker contract can be separated from the state machine. Workspace, prompt, skills, sandbox, caps and resume all work without ticket labels.
- A small external reconciler (about 300 lines) was enough to move tickets along. The full state machine was not required for useful work.
- Durability is a process-supervision problem, not a state-machine one. Running each worker as its own transient systemd unit survived caller crashes, compactions and login switches.
- A plain-file exit marker is enough for any waiter to know when a run ended.

The pieces, and what each one solved. All are committed as exhibits (see the last section).

| Piece | What it does |
|---|---|
| `codex-launch.sh` | aiur's worker contract without aiur. In order: one worker per ticket (checked through the live unit); refuses held tickets (`agent:paused`, `hold:*`, `pc:*`, closed); a usage gate that refuses at 98 % of the weekly window unless an explicit override is set; workspace prep; prompt assembly; sandbox writable roots copied from `.aiur/config` plus the roots aiur adds itself (it mirrors `src/lib/aiur/config/codex_sandbox_policy.ex`); model and effort chosen by label; `systemd-run` in a capped slice (MemoryHigh 4G, MemoryMax 5G, swap 1G, `OOMPolicy=continue`); TMPDIR inside the workspace. It then labels the issue `agent:in-progress` and waits up to 2 min for a thread id. Exit codes: 2 usage, 3 refused, 4/5 prompt, 6 workspace, 7 start failed. Last line: `exit=<n> codex-launch <kind> <ticket>`. |
| `codex-driver/codex-run.sh` | The run body (19 lines). Scrubs provider keys, GitHub tokens and Erlang env vars. Feeds the prompt on stdin. Writes a JSONL event log and stderr. Picks the thread id out of the stream for resume. Writes `pid`, `started_at`, `ended_at`, `exit`, and appends a row to `runs.tsv` for timing baselines. |
| `codex-driver/codex-prompt.py` | Rebuilds aiur's first prompt: shared instructions, the full SKILL.md of every label-mapped skill, `prompt.md`, then ticket comments wrapped as external content. It **fails loudly** when skills exceed the preload size cap. aiur paused silently at that point for 23 h (incident 12-09). `--resume` sends only the operator comments since the last start. |
| `prepare-workspace.sh` | Reproduces aiur's `after_create` / `before_run` hooks and env (`src/lib/aiur/workspace/hooks.ex`). Fast-forward-only branch sync. Runs `pnpm install` on the host when `node_modules` is missing, because sandboxed workers can't (read-only filesystem). |
| `codex-reconcile.sh` | A minimal state machine with verdicts: RUNNING, STALE (log idle 90 min), HELD, DONE, MERGE, WAIT, RED, REWORK, CONTINUE (exited with a draft PR), RESTART (exited with no PR), ERROR (second restart with no progress). Every resume goes through the launcher, so the usage gate always applies. |
| `codex-agent.sh` | A 10-line ticketless runner: one prompt file, one Codex account, `--sandbox workspace-write` with network, `CPUWeight=30`, a transient systemd unit, and a last line `exit=<n> codex-agent <name>`. Its Claude twin is `research-ticket.sh`. |
| `claude-headless/` | Makes Claude safe to run headless. `bin/claude` adds `--setting-sources project --strict-mcp-config`, because user-scope plugins (a Stop hook) held `claude --print` open for 20 min after its result. `stable-shim/claude` and `aiur-claude-stable` run a hard-linked copy of the last complete binary that is at least 2 min old, with auto-update off, because npm self-update removed the binary for about 18 s and 1 start in 10 failed. **aiur's own Claude backend still depends on this shim.** aiur source has no `--setting-sources` or `--strict-mcp-config` (0 files). |
| `mock-broker.py` | Brokered model calls for sandboxed workers. Workers can't hold keys, so they drop a request file in their workspace. The host runs `codex exec` or `claude -p` under caps (daily count, timeout, policy on inputs) and writes the result back with cost and token records. |
| `fleet-tick.py` (10-min timer) | Fleet control on top of the launcher. A load gate (15-min load above 95 stops the newest worker and requeues it at the front). Exit triage (no push, two failed runs in a row, rollout idle 30 min: all go to an operator inbox). Moves a ticket to `agent:ci-wait` when its PR gets a new mergeable head. Launches from a queue file, at most N running. |
| `pcfill2.sh` (second host) | Runs workers on a second machine over ssh with pid and exit files. Pauses launches for 15 min after 3 crashes under 180 s (a hand-made circuit breaker). Pauses while a game runs on that machine. Exits with markers such as `USAGE92` and `OUTOFWORK` so the waking agent knows why. |

The driver's design is in the OGM repo at `docs/research/2026-12-09-codex-driver/plan.md`. Its requirement R11 says one rebuilt aiur component should replace the driver later behind the same contract. This directive is that component.

### The contract the runner should implement
Treat this as a starting spec. Correct it where aiur's code shows a better shape.

- **Inputs**
  - backend (`codex`, `claude`, and any others aiur supports) and an account name that resolves to the account's home directory
  - prompt (file or stdin)
  - workspace: an existing directory, or create a scratch one
  - sandbox mode, writable roots, network on or off
  - model and effort
  - an env allowlist
  - run name and free-form labels for metadata
  - optional resume handle (thread or session id) plus a note
  - optional host (local or an ssh target)
- **Outputs.** A run id and a state directory with a stable, documented schema:
  - pid or unit name, `started_at`, `ended_at`
  - exit code, plus the **phase** the run ended in: `spawn`, `initialize`, `thread_start`, `first_turn`, `turn_n`, `final`
  - thread or session id
  - JSONL events, the final message, and the stderr tail
  - tokens, cost, and the usage-meter reading after the run
  - events on aiur's bus when a daemon is present (`run.started`, `run.phase`, `run.finished`)
- **Isolation**
  - a pinned, hard-linked agent binary with auto-update off
  - no user settings, plugins, MCP servers or hooks (for Claude: `--setting-sources project --strict-mcp-config --no-session-persistence`; for Codex: a skills directory with no `node_modules` trees)
  - provider keys, GitHub tokens and Erlang env vars scrubbed unless allowlisted
  - a per-run TMPDIR
  - a preflight that the cwd exists
- **Durability**
  - each run is its own transient systemd unit (or the platform's equivalent), never a child of the caller or the daemon
  - it survives caller death, context compaction, a login switch and a daemon restart; a daemon adopts live runs on boot
  - logs stay on disk after the unit is collected
- **Caps**
  - per backend, account and host: concurrency, a cgroup slice with memory and CPU limits
  - a usage gate (refuse above X % of the window, with an explicit override)
  - a daily count cap, a wall-clock timeout and an idle timeout
  - a load or PSI gate at start
  - a backend circuit breaker (see candidate 2)
- **Exit and wait contract**
  - `aiur run start …` prints the run id.
  - `aiur run wait <id> [--timeout s]` blocks and returns a fixed exit taxonomy: 0 ok, 3 refused, 6 workspace, 7 start failed, 124 timeout, 125 breaker open.
  - `aiur run show`, `aiur run stop` and `aiur run resume <id> --note …` complete the set.
  - Every run log ends in one terminal line, `exit=<n> run <id> phase=<p>`, so a plain-file waiter works.
  - `aiur listen --topic run.<id>` streams events when a daemon is running.

### Research tasks for directive 1
1. **Map the coupling.** Start in `src/lib/aiur/agent_runner.ex` and `src/lib/aiur/agent_runner/` (78 files, including `before_run.ex`, `first_turn_input.ex`, `fresh_thread.ex`, `ci_wait_transition.ex`, `agent_review_handoff.ex`), `src/lib/aiur/orchestrator.ex` and `orchestrator/`, `src/lib/aiur/codex/` (`app_server_port.ex`, `coding_agent.ex`), `src/lib/aiur/claude/coding_agent.ex`, `src/lib/aiur/workspace.ex` and `workspace/hooks.ex`, `src/lib/aiur/sandbox/`, `src/lib/aiur/config/codex_sandbox_policy.ex`, and `src/lib/aiur/workflow_engine.ex`. For each place where launching or supervising a worker reads or writes ticket state (labels, tracker writes, claims, dispatch budgets, GitHub calls), record the file, the function and what it depends on.
2. **Propose the seam.** Name the module boundary below which nothing knows about tickets, labels or GitHub. List what moves below it (process launch, isolation, caps, event capture, resume, exit taxonomy) and what stays above it (claims, labels, retries, rework, CI wait, merge).
3. **Check `aiur workflows start <type> <ticket>`.** It is the nearest existing entry point and is still bound to a ticket. Say whether it can become the ticketless runner or whether a new entry point is cleaner.
4. **Plan the migration.** Show how the ticket runner becomes a client of the new runner with no behaviour change, in steps small enough to merge one at a time.
5. **Define done.** `aiur run start --backend codex --prompt p.md --workspace /tmp/x` works on a machine with no daemon and no GitHub access, and returns a run record matching the schema above. The ticket runner calls the same code path. The OGM driver scripts can be deleted, with `codex-launch.sh` reduced to a thin wrapper or removed.

---

## What the earlier agents were forced to build: survey of 1,078 workaround scripts

Scope: 94 scripts in the Executor's script directory plus 984 in its scratchpad (all from 12-01 to 12-14; older ones were purged, so these counts undercount six weeks). 904 of them (84 %) are one-offs: named for a cycle, holding a hard-coded ticket or PR number, or referenced by nothing. About 190 are versioned copies (`.new`, `.v4`, `.pre-c35`). About 45 Executor scripts and fewer than 10 scratch scripts are live and load-bearing. Counts come from a regex classifier over names and contents, checked by hand on samples; treat them as ±10 %.

Themes, ranked by how strongly they point at an aiur gap:

| # | Theme | Scripts | The gap behind it |
|---|---|---|---|
| 1 | Model drives model, without the state machine | 43 | No ticketless, durable "run this agent" primitive (directive 1) |
| 2 | Unstick, requeue and label surgery | 27, plus label moves inside about 40 others | Ticket states that nothing automatically leaves |
| 3 | Backend health and fallback | about 6 code paths inside other scripts | No circuit breaker or failover |
| 4 | Daemon lifecycle, upgrade and supervision | 44 | Racy starts, cgroup escape, stalls, memory bloat, no safe upgrade |
| 5 | Landing: merge, batch, local CI, core bump | 46 | No merge train for repos without GitHub's merge queue; several landers at once |
| 6 | Operator event loops and waiters | 365 (the largest family) | No wait on external conditions; 0 of 1,078 scripts use `aiur listen` or `executor-wait` |
| 7 | Relaying human decisions to workers | 69 | `message` doesn't reach workers in review or CI-wait states |
| 8 | Review page build and publish | 162 | No review surface with media options (mostly OGM product, partly aiur) |
| 9 | Host steps for sandboxed workers | about 100 | No request → host runs it → result → resume channel |
| 10 | Usage meters, accounts, GitHub budget | 5, plus inline gates in about 10 | Stale meters, per-host meters for account-wide windows |
| 11 | Queues, features, board | about 11 | Queue writes with unknown outcomes, no move or delete |
| 12 | Workspace parity | 6 | Re-dispatched workspaces without dependencies; skills mirror hygiene |
| 13 | Publish, deploy reconcile, health | 29 | Mostly OGM's own deploy path (right layer, no aiur signal) |
| 14 | Game, asset and design one-offs | 188 | Not fleet work (no aiur signal) |

Two numbers stand out:
- **365 waiter scripts.** 216 wait for an `exit=` marker in a log, and 107 poll `gh pr view --json state`. The operator harness caps one foreground tool call at about 180 s, so each cycle wrote a fresh loop.
- **Mess concentrates where aiur is missing a feature.** Daemon supervision has 3 swap scripts with commit SHAs in their names, 8 copies of a CPU renice stopgap and 5 versions of `auto-update.sh`. Landing has 4 copies each of the batch lander and the local CI runner.

---

## The 10 feature candidates, as research questions

The Executor's nine first-hand problems from 2026-12-15 are folded into these candidates where they overlap:

| First-hand problem (12-15) | Where it lives below |
|---|---|
| 1. A fleet-wide worker failure looked like an idle fleet for 9.5 h | Candidate 2, root cause also in "Runners-up: workspace and skills hygiene" |
| 2. The usage meter goes stale and routing trusts it | Candidate 10 |
| 3. `main_watch` calls main green with no verdict | Candidate 6 |
| 4. Fixer tickets carry wrong facts and duplicate human work | Candidate 6 |
| 5. Dispatch races and stale label state | Candidate 3 |
| 6. Restarts escape resource limits | Candidate 4 |
| 7. The CLI under load, and its ergonomics | Candidate 4 (RPC timeouts), "Runners-up: queue ergonomics" (subcommands) |
| 8. No first-class drain mode | Candidate 6 |
| 9. Several merge pollers and one shared GitHub budget | Candidate 6 |

Setup for the first-hand problems: two daemons on one 12-core, 31 GB host. Core daemon: instance e110d74831, repo its-everdred/open-game-maker, cap 5 workers. Games daemon: instance 940a3884be, repo its-everdred/open-games, cap 6. Config is `.aiur/config` in each checkout, hot-reloaded. Workers were Codex first (`agent.priority: [codex, claude:sonnet]`). Build queues ordered the work.

### Candidate 1: standalone agent runner
This is directive 1 above. Evidence: 43 scripts, 169 runs on 110 tickets without the daemon, and aiur's own Claude backend depending on the OGM shim for isolation and binary stability.

### Candidate 2: backend circuit breaker, fallback, and one fleet-level alert
- **Evidence (first-hand problem 1).** From 00:47Z to 10:27Z on 12-15, every Codex worker on both daemons died about 47 s after `Resolved backend=codex`, with `Agent run failed ... :response_timeout` and `session_id=n/a`.
  - Each ticket retried 3 times, went to `agent:error` with `claim_released ... reason=agent_retry_exhausted ... operator recovery is required`, and stopped. Six core tickets were hit (one twice); the games daemon logged 18 of the same alert.
  - Meanwhile status said `AGENTS 0/5 (binding: ticket supply)`, `idle backoff active (no dispatchable demand)`, and labelled queues `STALLED >1h with free slots`. Nothing said "every Codex dispatch has failed the same way since 00:47Z".
  - The real cause was outside aiur: the Codex account's `skills` directory was a symlink into skill folders containing pnpm `node_modules`. Codex CLI 0.177.4 walks those trees on `thread/start` and never replies. `initialize` answered in 1 s; `thread/start` gave nothing in 90 s. A plain `codex exec` with the same home worked, so "Codex works" checks passed. Pointing `skills` at a mirror without `node_modules` fixed it (thread start: 2.9 s).
  - A similar `agent_response_timeout` hit an Open-Games ticket on 12-14.
  - The script survey found hand-made breakers: `pcfill2.sh` pauses launches for 15 min after 3 crashes under 180 s; `fleet-tick.py` sends "two failed runs in a row" to an inbox; two scratch scripts wait for the first "claude failed:" line.
- **The aiur gap.**
  - The bare `:response_timeout` names no phase, no elapsed time and no stderr.
  - No breaker: the same failure on N tickets in a row burns 3 retries per ticket and strands each one in `agent:error`, instead of pausing the backend once.
  - The fallback backend (`claude:sonnet`) was never tried, though the priority list names it.
  - No fleet-level alert, and status misreported the cause as "ticket supply".
  - A grep of main for `circuit_breaker` or `backend_health` finds nothing. aiur #9054 (surface Codex start failures: phase, stderr, missing cwd) is in progress; check whether it also covers the breaker and the fallback.
- **Done looks like.** N start failures with the same signature on one backend or account open a breaker: that backend stops taking dispatches, one P0 alert names the signature and the first failure time, and dispatch fails over to the next priority entry. Tickets that failed because of the breaker return to the queue, not to `agent:error`. Status shows "backend codex: breaker open since 00:47Z" instead of "ticket supply". A test injects a `thread_start` hang and asserts all of this.

### Candidate 3: automatic recovery from operator-only states
- **Evidence (first-hand problem 5, plus the survey).**
  - `unstick.py` encodes 7 recovery rules and says it should be retired by aiur #8394 (a recovery ledger with automatic recovery), which is still open.
  - `decide.sh` clears `agent:error` and reopens closed tickets. `file-ticket.sh` retries `--todo` until the `agent:todo` label sticks.
  - On 12-15, `github.dispatch_authorization.ambiguous: issue had no agent:* state label at dispatch time` fired seconds after a ticket was filed and queued. It recovered on retry, but it is a race between the label write and the poll.
  - Status also showed `tracker_observation stale reasons ["read_timeout"]` and `GitHub dependencies unknown (blockers_not_observed)` on many queue items.
  - Standing workarounds recorded in the OGM project rules, each a state nothing leaves automatically:
    - `orphaned_claim` after restarts (fix: remove `agent:in-progress` by hand and requeue, sometimes a second restart)
    - `latched_lifetime` after 80 dispatches (fix: `reset-budget`)
    - `claim_released` / "tracker retry exhausted" on a GitHub 504 during a tracker write, which moves even a draft to ci-wait
    - `max_agent_duration` pauses that nothing resumed
    - `before_run_failure` pauses with no retry; one sat 15 h (incidents 12-08 and 12-09)
    - `executor-answer` stuck in `dispatch_pending`, never delivered
    - workers in `agent:ci-wait` take no turn, so review asks sit unread
    - workers looping "no work remains" turns while holding slots
    - `--todo` answering "queued 0"
    - config cap edits that don't apply (only `set max-agents` takes)
    - `timeline_unreadable` when an issue's history passes 512 KB
  - Current main has `auto_resume` (`src/lib/aiur/orchestrator/auto_resume.ex`), `recover_*` paths, and `max_agent_duration` now releases to rework. On 12-15 status showed "AutoResume", but nothing resumed.
- **The aiur gap.** States that only an operator can leave, and label writes that race with polls.
- **Done looks like.** Every state has a documented automatic exit with a bounded wait, or an explicit "needs human" reason shown in status. For each recorded workaround above: a repro on current main, or "fixed by <PR>". `unstick.py` can be deleted.

### Candidate 4: a self-supervising daemon
- **Evidence (first-hand problems 6 and 7, plus 44 scripts).**
  - A restart (`restart --keep-agents --no-build`) took 92 s and launched the daemon's tmux server from the caller's cgroup. The core daemon and all its workers then ran inside the operator's own session, with no CPU or memory caps.
  - With 11 workers each running pnpm, tsc and Playwright, host load reached 139–165 on 12 cores. It killed the operator session twice and threatened a game server on the same host. The AIMD/PSI envelope did not prevent it. Worker count is the wrong unit: one worker's subprocesses can use 5 cores.
  - The tmux pane supervisor respawns a killed BEAM within seconds, so only `aiur-main stop` stops a daemon. `stop --help` performed a real stop instead of printing help.
  - `status` regularly passed the 10 s RPC timeout, once 120 s. Most calls needed `AIUR_CONTROL_RPC_TIMEOUT_SECONDS=90–120`. 45 scripts wrap calls in `retry.sh`; 74 set the timeout variable.
  - Scripts: `aiur-ensure-up.sh` and `aiur-restart.sh` (a shared restart lock, because two starters raced and left a daemon stopped; a 10-min boot grace), `og-dispatch-watchdog.sh` (restarts when dispatch stalls at `:ci_poll`), `og-cpu-split.sh`, and 8 copies of a renice stopgap waiting on aiur #8713.
  - Incidents: 12-08 (`:noconnection`), 12-11 (a paused daemon burning a core), 12-12 (BEAM at 7.4 GB, ignoring SIGTERM).
  - Current main has `launcher_watchdog.ex`, `system_cgroup` (reads limits only), `memory_watchdog` and `agent_resource_guard`.
- **The aiur gap.** No single-starter lock. Launch doesn't guarantee its cgroup. Admission counts workers, not their load. No self-heal on a dispatch stall or memory bloat. The CLI fails under load instead of degrading.
- **Done looks like.** Starting a daemon twice is a no-op. A daemon refuses to start outside its configured slice, or creates its own scope. Admission uses per-worker cgroup CPU or PSI. A dispatch stall or memory bloat restarts the daemon cleanly with agents kept. `status` answers within a few seconds under load, from a cached snapshot if needed. Every `--help` is side-effect free.

### Candidate 5: soak-gated release channel for the host's own aiur
- **Evidence.** `aiur-keep-current.sh`, `aiur-release-build.sh`, three swap scripts named for commits, and a rollback script written after an orchestrator crash loop on 12-01. `auto-update.sh` has its own soak gate. The OGM rule "run only aiur main" exists because local pins once drifted 78 commits from main for 17 days.
- **The aiur gap.** No built-in build → stage → swap → soak → roll back for the installed aiur.
- **Done looks like.** One command upgrades a host to current main, keeps agents running, watches health for a soak window, and rolls back on its own if the new build crash-loops or stops dispatching. It never runs during a merge or local CI run.

### Candidate 6: one landing path (merge train, main health, fixers, drain)
- **Evidence (first-hand problems 3, 4, 8 and 9, plus 46 scripts).**
  - **Main health (problem 3).** `merge_policy.main_watch.on_red: dispatch_fixer` was enabled. Main CI failed on one commit; a newer push had superseded it, and that run was still pending. Status said `main=green`, and no fixer was filed. The repo's CI concurrency keeps one running plus one pending main run, so each merge cancels the pending one: 16 of the last 25 main runs were cancelled. Under steady merging main almost never gets a verdict, and the watcher reads that as green. Filed as aiur #9052 (main_watch reads no verdict as green).
  - **Fixer quality (problem 4).** When `dispatch_fixer` did fire (twice), the fixer ticket named a cancelled run as "last green", blamed the wrong PRs, listed no failing tests, and said "Reproduce: mix test" in a pnpm repo. Both times a human-directed fix was already under way, so the ticket was a duplicate closed by hand. Nothing checks for an open main-fix PR or claim before filing. Filed as aiur #9053 (fixer ticket quality).
  - **Drain (problem 8).** OGM's rule: freeze new work when main is red, when more than 12 non-draft PRs are open, or when more than 3 conflict; drain (rebase, fix, merge on green); then release queues in priority order. aiur has no native form of this. The operator held about 20 build queues by hand and released them one at a time. Related: `agent.overlap_hot_paths`, `build_queue.max_active_sets`, and aiur #9049 (cap on open PRs with conflicts).
  - **Several landers (problem 9).** The core repo had `automerge.sh`, `ship-on-green.sh`, the operator's merge watcher and aiur's landing watcher running at once. The 5,000/h GitHub REST limit ran out at about 06:30Z, shared by the daemons, workers and scripts; aiur's budget broker governs only aiur's own calls. A batch lander is in progress as OGM #3067.
  - **Scripts.** `og-batch.sh` (a merge train: main plus all ready PRs merged in order, CI once for the union, a red batch bisected in halves, the green set merged in order with a head check), `og-merge.sh`, `og-local-ci.sh` (Open-Games runs CI locally because hosted Actions are limited there), `automerge.sh`, `ship-on-green.sh`, `drain.py`, and core-batch (already promoted to OGM main). Conflicts are not told to live workers (incident 12-08).
  - Current main has `landing_watch`, `local_merge_queue` (`src/lib/aiur/local_merge_queue/`), `conflict_update` and `main_watch`. Nobody has checked whether `local_merge_queue` batches and bisects.
- **The aiur gap.** No single owner of landing for repos without GitHub's merge queue. Main health ignores cancelled and superseded runs. Fixers duplicate work. No drain mode.
- **Done looks like.** One lander per repo, with a pluggable local CI command, batching and bisect. Main health is "unknown" until a commit gets a real verdict, and red is red even when a newer run is pending. Fixer tickets carry the failing tests, the right suspects, the repo's real test command, and check for an existing fix first. A drain mode freezes dispatch on stated conditions and releases queues in priority order on its own.

### Candidate 7: decision delivery that reaches a worker in any state
- **Evidence.** `decide.sh` (56 references) posts a comment, sends `rework --reason` and a `message`, because `message` alone never reaches a worker in human-review or ci-wait. 69 relay scripts, with 23+ per-cycle copies. `executor-answer` sticks in `dispatch_pending`. A multi-question Command can't be answered from the CLI (`question_answers :incomplete`). A non-blocking Command can expire unanswered. Comments on closed tickets are lost. There are no per-image picks.
- **The aiur gap.** Current main has `operator-relay-answer`, `rework --key` and `executor-moot`, but delivery into non-running states is still routed by hand.
- **Done looks like.** One command delivers a decision to a ticket in any state, wakes it if needed, and confirms delivery. Multi-question and per-image answers work from the CLI.

### Candidate 8: a general operator wait primitive
- **Evidence.** 365 waiter scripts: 216 match an `exit=` marker in a log, 107 poll `gh pr view --json state`. They wait for a PR merged by someone else, a marker in a merge or publish log, a changed production index, a new review card, a new open Command. **None of the 1,078 scripts use `aiur listen` or `executor-wait`.**
- **The aiur gap.** `aiur listen`, `executor-wait`, `executor-subscribe` and `operator.notify.*` exist, but cover aiur topics only. Part of the problem may be discoverability.
- **Done looks like.** `aiur wait` takes aiur topics and external conditions (PR state, a file marker, a URL content hash, a Command opening or closing), with a timeout and a fixed exit code. It is documented where operator agents will find it. Explain why operators didn't use the existing commands.

### Candidate 9: host-step broker for sandboxed workers
- **Evidence.** `host-steps.sh` (takes stills when a worker asks in its workpad), `mock-broker.py` (request files in the workspace), `catalog-on-ask.sh`, `qa-hook-once.sh`, about 100 capture scripts. Fourteen requests for stills sat unserved on 11-21 because only one game was wired up.
- **The aiur gap.** Workers can't run host browsers, keys or shared catalogs. They write an ask, the host runs it, and an operator reworks the ticket. No typed channel exists.
- **Done looks like.** A worker files a typed request. The host runs a registered handler under caps, attaches the result to the ticket and resumes the worker. Requests, costs and failures are visible in status.

### Candidate 10: account-wide usage meter with a defined stale-meter policy
- **Evidence (first-hand problem 2).** The Codex usage probe failed every time with `spawn: Could not cd to …/codex-usage-probe-NNNN` (it never creates its own cwd). `usage` showed codex `stale` for 28 h, and `unknown` after a restart. After every weekly reset the meter stays stale until a daemon restart, which keeps dispatch off Codex. Incidents 12-08: `usage_not_polled`, a duplicate account row, and a summary that shows only the worst of N accounts. The meter is per host while the provider's window is account-wide. `codex-usage.sh` takes the maximum reading across both hosts and detects prepaid-credit spending. `codex-launch.sh` gates starts on it.
- **The aiur gap.** Current main has `provider_meter_refresh`, `provider_meter_probe` (`src/lib/aiur/provider_meter_probe.ex`) and a reconciler. Nobody has defined how routing treats a stale or unknown meter.
- **Done looks like.** The probe creates its own cwd. Readings are account-wide across hosts. A stale meter has a stated policy (block, warn or ignore, with reasons) and an alert. A weekly reset is picked up without a restart. Starts are gated through the same meter the runner uses.

### Runners-up
- **Workspace and skills hygiene.** The 12-15 outage's root cause was `node_modules` under the Codex skills directory. `codex-skills-sync.sh` and a mirror timer now exclude them. Re-dispatched workspaces came back without `node_modules`, and workers couldn't install. aiur should own skills mirroring and dependency freshness, or refuse to start with a clear error.
- **Queue ergonomics (first-hand problem 7).** `queue release <name>` fails with `invalid ticket ID` (the form is `queue release --queue NAME`), while `queue set <name>` takes a positional name. `queue release --help` prints only a generic line. Queues held on purpose still show `STALLED >1h with free slots`. Incidents 12-08 and 12-14: queue add and remove report "outcome unknown", a move needs remove plus add, there is no queue delete, and `feature edit` silently does nothing.

---

## What did work on 12-15
- Config hot-reload applied `on_red: dispatch_fixer` within a second.
- `--todo` dispatched within seconds once the backend was healthy.
- Codex sessions started within 5 s after the skills fix.
- The driver ran 169 runs as separate systemd units, outside the operator session, so operator interrupts and compactions did not kill them.

## Cross-cutting questions
1. **The state graph.** Draw the ticket state graph from the code (orchestrator, agent runner, tracker writes). Mark every state that nothing leaves automatically, every edge only an operator can take, and the event that should move each one on.
2. **Backend failure policy.** For the same error on the same backend across N tickets: pause the backend, fail over, alert once? What exists today?
3. **Main health.** How should main health be computed when runs are cancelled or superseded? What should "red" mean for `dispatch_fixer`?
4. **Resource admission.** Can daemon launch guarantee its cgroup (a systemd-run scope, or refusing to start outside the slice)? Can admission count worker subprocess load instead of worker count?
5. **Drain.** What would a built-in drain mode look like, and how does it interact with build queues and `start_on`?
6. **Layering.** Once the runner exists, which of candidates 2–10 belong in the runner, which in the ticket layer, and which in the merge layer? A breaker and a usage gate probably belong in the runner, so that ticketless runs get them too. Confirm or correct this.

## Constraints
- Read and reproduce only on the NUC. The NUC daemons are stopped on Kevin's word: don't start, restart or reconfigure them. Reproduce in the aiur test suite or on a scratch instance of your own. Never touch Kevin's other daemon, instance 5c1b32aea9.
- File fixes as aiur-team/aiur issues or PRs through the normal flow: ticket → branch → PR → merge queue. No local pins, cherry-picks or off-main builds.
- Already filed or in progress. Extend these; don't duplicate them:
  - aiur #8394: recovery ledger with automatic recovery
  - aiur #8713: the issue the CPU renice stopgaps wait on
  - aiur #9049: cap on open PRs with conflicts
  - aiur #9051: account model preference
  - aiur #9052: main_watch reads no verdict as green
  - aiur #9053: fixer ticket quality
  - aiur #9054: surface Codex start failures (phase, stderr, missing cwd)
- Don't copy secrets, tokens or account details from any exhibit into issues.

## Exhibits
These host files have been committed to `docs/research/2026-12-15-aiur-improvements/` in its-everdred/open-game-maker, branch `research`, under their original names:
- `aiur-experience-brief-2026-12-15.md`: the Executor's first-hand account of 12-15 (the 9 problems, with log excerpts)
- `executor-scripts-themes-2026-12-15.md`: the full script survey (themes, keep-versus-dead lists, the runner spec)
- The driver: `codex-launch.sh`, `codex-driver/codex-run.sh`, `codex-driver/codex-prompt.py`, `prepare-workspace.sh`, `codex-reconcile.sh`, `codex-agent.sh`, `research-ticket.sh`
- `claude-headless/` (the isolation and stable-binary shims, without the binary itself)
- `mock-broker.py`, `fleet-tick.py`
- `unstick.py`, `decide.sh` and `file-ticket.sh` (candidates 3 and 7)

The driver's design is already in the same repo at `docs/research/2026-12-09-codex-driver/plan.md`.
