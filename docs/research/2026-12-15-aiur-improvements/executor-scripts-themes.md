# What the Executor was forced to build: off-main scripts as aiur signal (2026-12-15)

Read-only survey. Nothing was run, edited, moved or deleted. Inventory and classifier: `~/.cache/ogm-script-mine/{inv.py,classify.py,final.py}`; per-script rows (path, mtime, size, first comment line, aiur-main and gh verbs, how it drives a model, unit/CLAUDE.md/script references, theme, one-off flag) are in `~/.cache/ogm-script-mine/final.json`. Theme counts come from a regex classifier over names and contents. Treat them as ±10 %. I read samples by hand to check each theme.

aiur reference: `~/.aiur/ogm-release-src` at f27f959aa6 (main, 2026-12-13). That is the build the NUC runs. `~/github/aiur` is checked out at an Oct 31 commit, so it is not used here.

## 1. Top-line numbers

| | Executor dir (`~/.aiur/repo/.../executor`, depth ≤2) | Scratchpad (`~/.local/state/ogm/scratch`, depth 1) | Total |
|---|---|---|---|
| Scripts (`sh py ts mjs js`) | 94 (+4 extensionless claude shims in `claude-headless/`) | 984 (641 sh, 248 py, 68 mjs, 18 ts, 9 js) | 1,078 |
| Referenced by a systemd unit or `~/.local/bin` / jobs script | 14 | 6 | 20 |
| Named in OGM CLAUDE.md | 25 | 2 | 27 |
| Referenced by another script | 57 | 253 | |
| Referenced by nothing | 28 | 728 | 756 |
| One-off by name or orphaned (cycle/lane prefix `c123`/`s57`/`w50`, a hard-coded ticket or PR number, or an unreferenced scratch file) | ~30 | ~875 | **904 (84 %)** |
| Versioned copies (`.new`, `.pre-c35`, `.v4`, `2.sh`) | | | ~190 |

- **Scratchpad age.** Every scratch mtime falls between 12-01 and 12-14. Nothing from November survives there (purge or move), so these numbers undercount the 6 weeks.
- **What reached main.** Only `executor/core-batch{,-pc,-pc-receive}.sh` and `ops/executor/{core-batch*,merge-untested.py,reconcile-deploys.py,meta/prod-freshness.py,meta/sha-drift.sh}` did. In the decide path, `gm decide` (gm-cli) is now on main.
- **No secrets found.** A pattern scan matched only `automerge.sh` line 25, and that line is a secret-scanner regex, not a secret. No file was found to contain a real token. The scan is pattern-based only.
- **Live right now (12:30Z).** These four are running or firing:
  - `automerge.sh` (ogm-automerge, active)
  - `ship-on-green.sh` (timer)
  - `catalog-on-ask.sh` (timer)
  - `gh-app-token.sh` (timer)
- **Held by Kevin.** These sit behind the runtime drop-in `zz-kevin-hold.conf` (`ConditionPathExists=!/run/user/1001/ogm-kevin-hold`). All stopped at 12:15Z today:
  - `host-steps.sh`
  - `auto-update.sh`
  - `og-dispatch-watchdog.sh`
  - `unstick.py` (unit failed on signal at 12:17Z)
  - `fleet-tick.py`
  - the games daemon
- **Live in practice.** About 45 executor scripts are live and load-bearing (§5). Fewer than 10 scratch scripts are.

## 2. Themes, ranked by how strongly they point at an aiur gap

| # | Theme | Count (exec+scratch) | Examples | Gap or defect it compensates for | Status in aiur main (f27f959) | Still live? | Mess |
|---|---|---|---|---|---|---|---|
| 1 | **Model drives model**: Codex/Claude launched without the ticket state machine | 43 (13+30) | `codex-launch.sh` + `codex-driver/{codex-run.sh,codex-prompt.py,codex-usage.sh}` + `codex-reconcile.sh` + `prepare-workspace.sh`; `research-ticket.sh`; `codex-agent.sh`; `claude-headless/*`; `mock-broker.py`; scratch `pc-codex-task.sh`, `pcfill{,2,3}.sh`, `fleet-tick.py` | No ticketless, durable "run this agent" primitive. When the daemons were paused on 12-09, the Executor rebuilt aiur's worker contract by hand: workspace, prompt, skills, sandbox and resume. It ran 169 runs on 110 tickets between 12-10 and 12-13 (`~/.local/state/ogm/codex-driver/*/runs.tsv`). Also: Claude headless hangs on user plugins (CLAUDE.md "Khala's Stop hook held every turn open 20 min"), and npm self-update removes the binary for about 18 s | No standalone runner. `aiur workflows start <type> <ticket>` is still ticket-bound. No `--setting-sources`/`--strict-mcp-config` in src (grep: 0 files). #9054 adds start-phase diagnostics | Yes. `research-ticket.sh` and `codex-agent.sh` ran research agents today. The driver has been held since 12-14. aiur-claude-stable is still aiur's Claude backend | Medium. The driver is designed (`docs/research/2026-12-09-codex-driver/plan.md`). PC fill exists in 3 versions with hard-coded end times |
| 2 | **Unstick, requeue and label surgery** | 27 (6+21), plus label moves inside about 40 others | `unstick.py` (7 rules, "retire with aiur-team/aiur#8394"), `decide.sh` (clears `agent:error`, reopens closed tickets), `file-ticket.sh` (retries `--todo` until the label sticks), `fresh-thread.sh`, `refill-todo.sh`, `crb-*.sh` | Operator-only states that nothing leaves: `agent:error` after `agent_retry_exhausted`, `claim_released`, `orphaned_claim`, `latched_lifetime`, `before_run_failure` pauses with no retry (incidents 12-08/09), "no-op turn limit" loops, human-review after a merge, `--todo` answering "queued 0" | `auto_resume`, `recover_*` and `max_agent_duration` (it now releases to rework) exist. No auto-leave from `agent:error` / retry-exhausted (brief §1, 12-15). #8394 (ledger plus auto-recovery) is still open per the unit description | unstick timer held. decide and file-ticket are used daily | Low code mess, but rule thresholds are tuned by hand |
| 3 | **Backend health and fallback** (inside other scripts) | about 6 code paths | `pcfill2.sh`: 3 crashes under 180 s pause launches for 15 min (a hand-made circuit breaker). `fleet-tick.py`: "two failed runs in a row → inbox". `scratch/c34-claudefail.sh` / `c35-claudefail.sh` wait for the first "claude failed:" line | One broken Codex home killed every worker for 9.5 h. Status said "ticket supply". No breaker; the `claude:sonnet` fallback was never tried (brief §1) | No breaker or quarantine found (grep `circuit_breaker` / `backend_health`: 0). #9054 covers diagnostics only | The patterns are live inside the driver scripts | n/a |
| 4 | **Daemon lifecycle, upgrade and supervision** | 44 (11+33) | `aiur-ensure-up.sh`, `aiur-restart.sh` (shared restart lock, 10-min boot grace), `og-dispatch-watchdog.sh` (restarts on `:ci_poll` stall), `og-cpu-split.sh`, `aiur-keep-current.sh`, `aiur-release-build.sh`, `aiur-swap-*.sh` ×3, `aiur-rollback-50766c8d4.sh`, `auto-update.sh` (+ `.new` and `.v3`–`.v5` copies), scratch `c28`–`c35-renice-games.sh` ×8 ("stopgap for aiur#8713") | Two starters race and leave a daemon STOPPED. Boot exceeds 120 s under load. A restart escapes its cgroup (brief §6). The BEAM bloats to 7.4 GB and ignores SIGTERM (incident 12-12). Dispatch stalls at `:ci_poll`. No soak-gated self-upgrade or rollback. RPC timeouts under load (`retry.sh` in 45 scripts, `AIUR_CONTROL_RPC_TIMEOUT_SECONDS` in 74) | `launcher_watchdog`, `system_cgroup` (reads limits only), `memory_watchdog`, `agent_resource_guard` exist. Launch does not guarantee a slice. No restart lock. No dispatch-stall self-restart | Yes: ensure-up, restart, keep-current, auto-update, watchdog (the last three held now) | High: 3 swap scripts with SHAs in the name, 8 renice copies, 5 auto-update versions |
| 5 | **Landing**: merge, batch, local CI, core bump | 46 (18+28) | `og-batch.sh` (merge-train with bisect), `og-merge.sh`, `og-local-ci.sh` (+4 versioned copies), `automerge.sh`, `ship-on-green.sh`, `scratch/merge-watch.sh`, `drain.py`, `pc-batch.sh`, `core-batch*.sh`, `bump-rerun.sh`, `core-bump-auto.py` | No GitHub merge queue on a user-owned repo. Open-Games Actions billing-blocked, so CI runs locally. No merge-on-green (Kevin 12-01 "ship after tests pass"). Three landers ran at once and shared the 5,000/h REST budget (brief §9). Conflicts are not told to live workers (incident 12-08) | `landing_watch`, `local_merge_queue`, `conflict_update` and `main_watch` exist. main_watch reports false green (#9052). Not checked whether `local_merge_queue` batches and bisects | Yes: automerge and ship-on-green fire. host-steps' og-batch is held. core-batch is on main | Medium-high: 4 og-batch and 4 og-local-ci copies in scratch, plus scratch install/swap waiters (`c34-install.sh`, `c35-dpswap2.sh`) |
| 6 | **Operator event loops and waiters** | 365 (11+354), the largest family | `c100`–`c119loop.sh` / `watch.sh`, `c121`–`c131tick.sh`, `c26`–`c40-loop.sh`, `c134wait{,2..5}.sh`, `hs14-wait.sh`, `s21-tick.sh`, `w50.sh`; executor `command-listener.sh`, `watchdog.sh`, `v5-watch.sh` | A wake on arbitrary conditions: PR merged, `exit=` marker in an og-merge/og-publish log, prod index changed, new review card, a new open Command. One foreground tool call is capped at about 180 s, so each cycle rewrote a "slice" loop. 216 scripts wait on an `exit=` marker; 107 poll `gh pr view --json state` | `aiur listen`, `executor-wait`, `executor-subscribe` and `operator.notify.*` exist. **Zero of the 1,078 scripts use `aiur listen` or `executor-wait`.** They cover aiur topics only, not external logs, PRs merged by others, deploys or the review page | Only the latest cycle's loop at a time. Hundreds are dead | Very high: one copy per cycle, hard-coded PR lists (`for p in 2283 2287 2288 2333`) |
| 7 | **Relaying Kevin's picks and decisions to workers** | 69 (5+64) | `decide.sh` (comment + `rework --reason` + `message`), `og-rework.sh`, `pick-page.sh`, scratch `hand63/74/77.sh`, `c114`–`c119imgrelay.py`, `c122deliver.sh`, `relay-batch.sh`, `rloop.sh`/`pcycle.sh`; plus `~/.local/share/ogm/review-relay/rloop3.sh` (unit) | `message` never reaches a worker in human-review or ci-wait. `executor-answer` sticks in `dispatch_pending`. A multi-question Command can't be answered from the CLI. A non-blocking Command expires unanswered. Comments on closed tickets are lost. No per-image picks | `operator-relay-answer`, `rework --key` and `executor-moot` exist. Delivery into non-running states is still routed by hand (via `rework`) | Yes: the review-relay unit and `decide.sh` (56 references) | High: per-cycle copies |
| 8 | **Review page build and publish** (the human decision surface) | 162 (3+159) | `c76`–`c131rebuild.sh` (44), `cNNNnewfiles.py` (37), `cNNNcommit.sh` (34), `review-all-build.py`, `lineups-and-cards.py`, `play_gate.py` | No in-app or aiur review surface with media options, per-image picks and "uncarded round" detection, so an artifact page is rebuilt from workpads every cycle | aiur Commands support `--media`, and aiur has a dashboard. OGM in-app review is core #843. This is mostly OGM product, partly aiur (Command-with-media review UI) | `review-all-build.py` and relay are live. The 140 `cNNN` copies are dead | Very high |
| 9 | **Host steps**: privileged work done for sandboxed workers | 100 capture (11+89) plus parts of 5 | `host-steps.sh` step 2 (stills on a workpad ask), `mock-broker.py` (request files in the workspace), `catalog-on-ask.sh`, `qa-hook-once.sh`, `shell-local/*`, scratch `c33-play*.sh`, `prod-shots.mjs` | Workers can't run host browsers, keys or the shared catalog. They write an ask in the workpad or a request file, the host runs it and reworks the ticket. aiur has no "host-step request → result → resume" channel | None found | Yes: catalog-on-ask (timer), mock-broker, shell-local. host-steps is held | Medium |
| 10 | **Usage meters, accounts and GitHub budget** | 5 (2+3), plus inline gates in about 10 | `codex-driver/codex-usage.sh` (account-wide meter across NUC and PC sessions), scratch `usage-guard.sh`, `claude-usage-gate.sh`; `gh-app-token.sh` | Meter stale for 28 h, or `usage_not_polled` (incidents 12-08, brief §2). The meter is per host while the window is account-wide. Summary shows "worst of N" only. The GitHub budget is shared with scripts | `provider_meter_refresh` / `_probe` / `_reconciler` and `github/app_token_refresher` exist. The probe fails on a missing cwd (brief §2) | gh-app-token is live. The rest live inside the driver | Low |
| 11 | **Queues, features, board** | about 11 | `apply-queues.sh`, `fix-queue.py`, `apply-board.py` (in incidents), `epic-icons.sh` | Queue add/remove "outcome unknown". A move needs remove+add. No queue delete. Queue and feature are not bound. `feature edit` silently does nothing (incidents 12-08 and 12-14) | Queues and features exist; the incidents are unfiled | Occasional | Low |
| 12 | **Workspace parity** | 6 | `prepare-workspace.sh`, `ws-deps-fresh.sh`, `gm-latest-shim.sh`, `materialize-workspace.sh`, `codex-skills-sync.sh` (+ `~/.local/bin/codex-skills-mirror.sh` timer) | Re-dispatched workspaces lack `node_modules` and workers can't install (EROFS). The skills mirror must exclude `node_modules`: Codex 0.177 hangs walking them, which caused the 12-15 outage | Hooks exist. No skills-mirror hygiene | Yes: the mirror timer and shim hooks | Low |
| 13 | Publish/deploy reconcile, health/metrics | 29 | `og-publish*.sh`, `rd.py` (now `ops/executor/reconcile-deploys.py` on main), `stack-health.sh`, `quick-check.sh` | Mostly OGM's own deploy path (right layer) | n/a | Yes | Low |
| 14 | Game, asset and design content one-offs | 188 | `c31-2017.sh`, `charcrop.py`, `footers2.mjs`, `cNNNw12.py` | Not fleet work; no aiur signal | n/a | No | n/a |

## 3. Model drives model

### What exists and what each piece solved

| Piece | Solves |
|---|---|
| `claude-headless/bin/claude` (11-21) | Isolation. User-scope settings loaded Khala's `asyncRewake` Stop hook, which held `claude --print` open after its result until aiur's 20-min stall kill. Adds `--setting-sources project --strict-mcp-config`. |
| `claude-headless/stable-shim/claude` + `aiur-claude-stable` (11-22) | **Binary stability.** npm self-update removes `claude` for about 18 s (1 start in 10 failed), so it keeps a hard link to the last complete `claude.exe` that is at least 2 min old and sets `DISABLE_AUTOUPDATER=1`. **Version drift.** The global aiur-claude kept reverting to 1.3.0, which passes no isolation flags; the shim adds them only when the caller didn't. |
| `research-ticket.sh` (12-14) | **Durability.** It runs as a `systemd-run --user --collect` unit, so a main-session interrupt or compaction can't kill it. **Login choice.** `CLAUDE_CONFIG_DIR`. **Settings.** The pinned binary plus `--setting-sources project --strict-mcp-config --no-session-persistence --permission-mode bypassPermissions`. **Contract.** One log per name, and the last line is `exit=<n> research-ticket <name>`, a terminal marker any waiter can match. |
| `codex-agent.sh` (12-15) | The Codex twin. Account by `CODEX_HOME`, `--sandbox workspace-write` with network, `--skip-git-repo-check`, CPUWeight=30, the same exit marker. |
| `codex-launch.sh` | aiur's worker contract without aiur. Steps 1–5 are checks, step 6 is the command, step 7 the start:<br>1. One worker per ticket, checked through the live unit.<br>2. Holds: `agent:paused`, `hold:*`, `pc:*`, closed.<br>3. Usage gate: refuses at 98 % weekly; `CODEX_ALLOW_OVER=1` is Kevin-only.<br>4. Workspace prep.<br>5. Prompt assembly.<br>6. Sandbox writable roots copied from `.aiur/config` plus the roots aiur adds itself (it cites `codex_sandbox_policy.ex:300-335`); model and effort overrides by label (`role:ui` → Sol/ultra); `systemd-run` in `ogm-games.slice` with MemoryHigh 4G / Max 5G / Swap 1G, `OOMPolicy=continue`; TMPDIR inside the workspace.<br>7. Labels the issue `agent:in-progress` and waits up to 2 min for a thread id.<br>Exit codes: 2 usage, 3 refused, 4/5 prompt, 6 workspace, 7 start failed. |
| `codex-driver/codex-run.sh` | Run body. Scrubs `OPENAI/ANTHROPIC/OPENROUTER` keys, `GH_TOKEN` and Erlang vars. Writes a JSONL event log and stderr. Captures the thread id from the stream for resume. Writes `pid`, `started_at`, `ended_at`, `exit`, and appends to `runs.tsv` for timing baselines. |
| `codex-driver/codex-prompt.py` | Rebuilds aiur's first prompt: shared instructions, the full SKILL.md of every label-mapped skill, then `prompt.md`, then comments as `<external-content>`. **Fails loudly** when skills exceed `preload_max_bytes`; aiur paused silently there for 23 h (incident 12-09). `--resume` sends only the Executor comments since the last start. |
| `codex-reconcile.sh` | A minimal state machine. Verdicts: RUNNING, STALE (log idle 90 min), HELD, DONE, MERGE, WAIT, RED, REWORK, CONTINUE (exited with a draft), RESTART (exited with no PR), ERROR (second no-progress restart). Every resume goes through the launcher, so the usage gate always applies. |
| `prepare-workspace.sh` | Reproduces aiur's `after_create` / `before_run` hooks and env (`hooks.ex:364-402`). Fast-forward-only branch sync. Host `pnpm install` when `node_modules` is missing. |
| `codex-driver/codex-usage.sh` | Account-wide Codex meter: reads both the NUC's and the PC's rollouts, and the highest reading in the window wins. Notes when prepaid credits are being spent. |
| `scratch/pc-codex-task.sh`, `pcfill{,2,3}.sh` | **Remote host.** Runs on the PC over ssh: bare-cache clones, `setsid nohup`, pid/exit files. **Fleet control.** Keeps N live, reconciling the live set from pid and exit files. **Game guard.** Pauses while a Wine/Proton game runs. **Breaker.** 3 crashes under 180 s pause launches for 15 min. **Usage.** Exits with markers USAGE92 / USAGEKILL / OUTOFWORK / REACHED12 so the waking agent acts. |
| `scratch/fleet-tick.py` (timer, 10 min) | **Load gate.** At 15-min load above 95 it stops the newest worker and requeues it at the front. **Exit triage.** Exits with no push, two failed runs in a row, and rollouts idle 30 min go to the inbox. **CI flip.** Moves a ticket to `agent:ci-wait` when GitHub reports a new mergeable head. **Launches.** Launches from a queue file. |
| `mock-broker.py` | **Brokered model calls for sandboxed workers.** Workers can't hold keys (bwrap `--clearenv`), so they drop `.gm-mock/requests/<id>.json`; the host runs `codex exec --json -c features.image_generation=true` (timeout 900 s) or `claude -p --output-format json --allowedTools Read` under the second login. **Retries.** Retries while the claude binary is missing. **Records.** Cost, tokens and the Codex week % per call. **Caps.** A daily cap. **Policy.** Pack-rights policy on references. |

### What a standalone aiur "drive an agent" component needs

It should be usable without a ticket and without the label state machine. The ticket runner should become one client of it.

- **Inputs**
  - backend (`codex` / `claude` / `opencode`) and account name, which resolves to `CODEX_HOME` or `CLAUDE_CONFIG_DIR`
  - prompt (file or stdin)
  - cwd/workspace (optional: create a scratch one)
  - sandbox mode, writable roots, network on/off
  - model and effort
  - env allowlist
  - run name and labels for metadata
  - optional resume handle (thread or session id)
  - optional host (local or ssh target)
- **Outputs.** A run id and a state dir with a stable schema:
  - `pid` / `unit`, `started_at` / `ended_at`
  - `exit`, plus a **phase** where it ended (`spawn`, `initialize`, `thread_start`, `first_turn`, `turn_n`, `final`)
  - thread or session id
  - JSONL events and the last message
  - stderr tail
  - tokens, cost and the meter reading after the run
  - one `run.*` event on aiur's bus (`run.started`, `run.phase`, `run.finished`)
- **Isolation**
  - pinned, hard-linked agent binary with auto-update off
  - no user settings, plugins, MCP or hooks (`--setting-sources project --strict-mcp-config --no-session-persistence`; for Codex, a skills dir with no `node_modules` trees)
  - provider API keys, gh tokens and Erlang vars scrubbed unless allowlisted
  - per-run TMPDIR
  - preflight that the cwd exists (the usage probe failed on this)
- **Durability**
  - each run is its own transient systemd unit (or equivalent), not a child of the caller or the daemon
  - survives caller death, compaction, login switch and daemon restart, and the daemon adopts it on boot
  - `--collect` and logs kept on disk
- **Caps**
  - per backend, account and host: concurrency, cgroup slice with MemoryHigh/Max and CPU weight or quota
  - usage gate (refuse at X % of the window, with an explicit override)
  - daily count cap (as mock-broker has), wall-clock and idle timeouts
  - a load or PSI gate on start
  - **a backend circuit breaker**: N start failures with the same signature pause that backend or account, raise one alert, and optionally fail over (pcfill's 3-in-180-s rule, generalised)
- **Exit and wait contract**
  - `aiur run start …` prints the run id. `aiur run wait <id> [--timeout s]` blocks and returns the agent's exit code mapped to a fixed taxonomy (0 ok, 3 refused, 6 workspace, 7 start failed, 124 timeout, 125 breaker-open).
  - `aiur run show`, `run stop` and `run resume <id> --note` complete the set.
  - Every run log ends in one terminal line `exit=<n> run <id> phase=<p>` for plain-file waiters.
  - `aiur listen --topic run.<id>` streams the events.
- **Brokered calls.** Sandboxed workers need a request/response channel for host-held capabilities (image generation, look checks, CI, browser stills) with caps and cost records. This is the mock-broker and host-steps pattern.

## 4. Ten strongest "belongs in aiur as a modular feature" candidates

1. **Standalone agent runner** (`aiur run`; spec in §3).
   - Evidence: 43 scripts. The 12-09 Codex driver rebuilt the worker contract and ran 169 runs.
   - Evidence: `research-ticket.sh` and `codex-agent.sh` run today's research agents.
   - Evidence: the claude-headless shims fix isolation and binary churn for aiur's own Claude backend.
   - Evidence: the driver plan's own R11, "one rebuilt aiur component can replace it later behind the same contract".
2. **Backend circuit breaker with fallback and one fleet-level alert.**
   - Evidence: the 9.5 h outage on 12-15 (brief §1), shown as "ticket supply".
   - Evidence: the hand-rolled breakers in `pcfill2.sh` and `fleet-tick.py`.
   - Evidence: `agent_response_timeout` on og#1501 (12-14).
3. **Auto-recovery from operator-only states.**
   - Evidence: `unstick.py`'s 7 rules, a stopgap tied to aiur#8394.
   - Evidence: CLAUDE.md's standing workarounds (`orphaned_claim`, `latched_lifetime`, `claim_released`, `max_agent_duration`, ci-wait with no turn).
   - Evidence: `before_run_failure` pauses that sat 15 h (incidents 12-08/09).
   - Evidence: `decide.sh` clears `agent:error` and reopens closed tickets.
4. **Self-supervising daemon launch.** This means: a single-starter lock, guaranteed cgroup or slice (refuse to start outside it), boot grace tuned by load, a dispatch-stall self-heal, memory-bloat self-restart, and CLI RPCs that degrade gracefully.
   - Evidence: `aiur-ensure-up.sh`, `aiur-restart.sh`, `og-dispatch-watchdog.sh`, `og-cpu-split.sh`, 8 `renice` stopgaps for aiur#8713, `retry.sh` in 45 scripts.
   - Evidence: incidents 12-08 (`:noconnection`), 12-11 (a paused daemon burning a core), 12-12 (7.4 GB, ignored SIGTERM); brief §6.
5. **Soak-gated release channel** (build, stage, swap, roll back) for the host's own aiur.
   - Evidence: `aiur-keep-current.sh`, `aiur-release-build.sh`, `aiur-swap-{c41024192,c7b413440,50766c8d4}.sh`, `aiur-rollback-50766c8d4.sh` (an orchestrator crash loop on 12-01), and `auto-update.sh`'s `.aiur-safe` soak gate.
   - Evidence: the CLAUDE.md "aiur main only" rule exists because pins drifted 78 commits.
6. **Batch lander / merge train for repos without GitHub's merge queue**, with a pluggable local CI runner, bisect, and a single owner of landing.
   - Evidence: `og-batch.sh`, `og-merge.sh`, `og-local-ci.sh`, `automerge.sh`, `ship-on-green.sh`, `merge-watch.sh`, `drain.py`, `pc-batch.sh`, and core-batch (already promoted to main as OGM ops).
   - Evidence: three concurrent landers (brief §9). Check first whether `local_merge_queue` already covers batching.
7. **Decision delivery that reaches a worker in any state**, plus multi-question and per-image answers from the CLI.
   - Evidence: `decide.sh` (56 references) exists because `message` doesn't reach human-review or ci-wait workers.
   - Evidence: 23+ `hand`/`imgrelay`/`deliver` copies.
   - Evidence: CLAUDE.md on `dispatch_pending` and `question_answers :incomplete`.
8. **A generic operator wait primitive** that can wait on external conditions as well as aiur topics: PR state, a file or log marker, a URL hash, Command open/close.
   - Evidence: 365 waiter scripts, 216 matching `exit=` markers, 107 polling `gh pr view state`. None use `aiur listen` or `executor-wait`.
   - Evidence: the harness's 180 s foreground cap forced a new "slice" loop per cycle.
   - The fix may be partly discoverability. The rest is that aiur's event bus doesn't carry the external sources.
9. **Host-step broker for sandboxed workers**: typed request, host execution under caps, result attached, ticket resumed.
   - Evidence: `host-steps.sh` step 2 (stills), `mock-broker.py`, `catalog-on-ask.sh`, `qa-hook-once.sh`.
   - Evidence: CLAUDE.md "Host-only steps … workers stage files … I run it", and the 14 Dusk Helm stills asks that sat unserved (11-21).
10. **Account-wide usage meter with a defined stale-meter policy, gating starts.**
    - Evidence: `codex-usage.sh` (cross-host max, credits detection), `usage-guard.sh`, the launch gate in `codex-launch.sh`.
    - Evidence: incidents 12-08 (`usage_not_polled`, duplicate account row, worst-only summary) and brief §2 (28 h stale, probe missing its cwd).

Runners-up:
- Workspace and skills hygiene: `prepare-workspace.sh`, `ws-deps-fresh.sh`, `codex-skills-sync.sh`. The 12-15 root cause was `node_modules` under skills.
- Queue ergonomics: move, delete, bind to a feature, and determinate write outcomes (incidents 12-08 and 12-14).
- A drain or freeze mode (brief §8).

## 5. Keep vs dead

**Keep (live and load-bearing; promote or replace before deleting):**
- **Landing (games):** `host-steps.sh`, `og-batch.sh`, `og-merge.sh`, `og-local-ci.sh`, `og-affected-games.ts`, `og-design-parity.sh`, `og-review-media-guard.sh`, `og-rework.sh`
- **Publishing:** `og-publish.sh` and its sourced `og-publish-{parallel,slots,sha,scope}.sh`
- **Core bump:** `bump-rerun.sh`, `bump-pr-body.sh`, `core-bump-auto.py`, `core-bump-request.sh`, `og-core-bump.sh`
- **Core merging:** `automerge.sh`, `ship-on-green.sh`, `core-batch*.sh` (already on main)
- **Daemon supervision:** `auto-update.sh`, `aiur-ensure-up.sh`, `aiur-restart.sh`, `aiur-keep-current.sh`, `aiur-release-build.sh`, `og-dispatch-watchdog.sh`, `og-cpu-split.sh`
- **Ticket handling:** `unstick.py`, `decide.sh`, `file-ticket.sh`, `fresh-thread.sh`, `retry.sh`, `procs.sh`, `command-listener.sh`
- **Model driving:** `claude-headless/*` (aiur's Claude backend depends on it), `research-ticket.sh`, `codex-agent.sh`, `codex-launch.sh`, `codex-driver/*`, `codex-reconcile.sh`, `prepare-workspace.sh`, `codex-skills-sync.sh`, `mock-broker.py`
- **Workspace hooks:** `gm-latest-shim.sh`, `ws-deps-fresh.sh`
- **Host steps:** `shell-local/{run.sh,clip.sh,*.spec.ts,*.config.ts}`, `shell-games-refresh.sh`, `catalog-on-ask.sh`, `qa-hook-once.sh`
- **Host and stack guards:** `stack-health.sh`, `prune-stale-dist.sh`, `quiet-hours.sh`, `gh-app-token.sh`, `pick-page.sh`, `agent-context.sh`
- **Scratch:** `fleet-tick.{sh,py}` (unit), `review-all-build.py`, `usage-guard.sh`

**Clearly dead:**
- **Superseded aiur swaps:** `aiur-swap-{c41024192,c7b413440,50766c8d4}.sh`, `aiur-rollback-50766c8d4.sh`
- **Finished one-off waits:** `.wake-auto-update-after-bump.sh`, `restorebound-after-1775.sh`, `v5-watch.sh`
- **Early-November scripts:** `note.sh`, `status.sh`, `watchdog.sh` (11-03; its "unit" match was a name collision with `og-dispatch-watchdog.sh` / `pz-watchdog.sh`), `epic-icons.sh`, `progress.py`, `shell-shots.mjs`
- **Retired paths:** `tell-aiur.sh`, `og-publish-flush.sh` (timer disabled), `og-publish-all.sh`, `pc-rework.sh` (PC stand-down), `pr-related-fix.sh`, `sonniss-fetch{,-retry}.sh`, `bump-rerun.test.sh` (a test, not wired), `shell-local/wall-run.sh`
- **`local-ci.sh`** (11-02) is dormant. CLAUDE.md still names it for Actions outages.
- **Scratch, about 875 files:**
  - every `cNNN-*`, `sNN-*`, `wNN`, `hand*`, `*imgrelay*`, `cNNN{loop,watch,tick,cycle,slice,snap,ev,rebuild,newfiles,commit}` copy
  - versioned copies: `host-steps.{new,pre-c34..c38,c38a}.sh`, `og-batch.{new,pre-*}.sh`, `og-local-ci.{new,parity.new,pre-*}.sh`, `auto-update.{new,v3,v4,v5}.sh`
  - `cNN-renice-games.sh` ×8, the heap probes, and `pcfill.sh` / `pcfill2.sh` (end times past)

Per the no-delete-without-confirm rule, these are listed only. Nothing was removed.
