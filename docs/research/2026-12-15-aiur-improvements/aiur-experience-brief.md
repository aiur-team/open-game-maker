# Brief: why aiur stops making progress, from one Executor's 12-hour run (2026-12-15)

You are researching how to make aiur (the agent-fleet runner at aiur-team/aiur) keep tickets moving without an operator rescuing them. Below is what the OGM Executor (a Claude session coordinating two aiur daemons on the NUC host) actually hit between 02:40Z and 12:30Z on 2026-12-15, plus older recurring failures recorded in the OGM project rules. Everything is first-hand unless marked "recorded earlier". Your output: a ranked list of root causes in aiur's ticket state machine, dispatch and supervision, each with evidence, the smallest fix, a test that would have caught it, and the aiur-team/aiur issue it belongs to (existing or new).

## Setup
- Two daemons on one 12-core, 31 GB host, run with `aiur-main`, a launcher for aiur main.
  - Core: instance e110d74831, repo its-everdred/open-game-maker, cap 5 workers.
  - Games: instance 940a3884be, repo its-everdred/open-games, cap 6 workers.
- Config is `.aiur/config` in each checkout, hot-reloaded.
- Workers are Codex (`agent.priority: [codex, claude:sonnet]`) with CODEX_HOME at `~/.aiur/accounts/codex/gamebuilder`.
- Tickets are GitHub issues with `agent:*` state labels. Build queues order the work.
- Logs:
  - NUC `~/.aiur/logs/<boot>/log/aiur.log`
  - per-ticket logs `log/github-<repo>.<n>.log` and `.agent_events.jsonl`
  - alerts `~/.config/aiur/e110d74831/open-game-maker/*.alerts.ndjson`
  - incident log `~/.local/state/ogm/aiur-incidents.jsonl`

## Problems observed (in order of cost)

### 1. A fleet-wide worker failure looked like an idle fleet for 9.5 hours
- **Symptom:** from 00:47Z to 10:27Z, every Codex worker on both daemons died about 47 s after `Resolved backend=codex` with `Agent run failed ... :response_timeout`, and `session_id=n/a`. Each ticket retried 3 times, went to `agent:error` with the alert `claim_released ... reason=agent_retry_exhausted ... Automatic re-claim is not scheduled; operator recovery is required`, and stopped.
  - Core tickets hit: #3033, #3001, #3002, #3062, #3063, #3067 (twice).
  - The games daemon logged 18 of the same alert.
- **What status showed meanwhile:**
  - `AGENTS 0/5 (binding: ticket supply)`, `idle backoff active (no dispatchable demand)`.
  - Queues labelled `STALLED >1h with free slots`.
  - Nothing said "every dispatch on backend codex has failed the same way since 00:47Z". A per-ticket alert fired each time, but no fleet-level one.
- **Real cause (outside aiur):** `CODEX_HOME/skills` was a symlink into skill folders that contain pnpm `node_modules`. Codex CLI 0.177.4 walks those trees on `thread/start` and never replies.
  - `initialize` answered in 1 s; `thread/start` gave no reply in 90 s. Reproduced by hand with a JSON-RPC driver.
  - A plain `codex exec` with the same home answered, so "Codex works" checks passed.
  - Fixed by pointing `skills` at a mirror without `node_modules`. Thread start then took 2.9 s.
- **aiur gaps:**
  - The bare `:response_timeout` names no phase (initialize vs thread/start vs first turn), no elapsed time and no stderr.
  - No circuit breaker: the same backend failure on N tickets in a row should pause that backend and raise one P0. It should not burn 3 retries per ticket and strand each one in `agent:error`.
  - Recovery is fully manual: remove `agent:error` and `agent:in-progress` with gh, then `aiur-main --todo <n>`. "AutoResume" appears in status, but nothing resumed.
  - The fallback backend (`claude:sonnet`) was never tried, although priority lists it.
  - PC-Aiur's in-flight fix, aiur-team/aiur#9054, adds phase, stderr and the missing-cwd report. Check whether it also covers the circuit breaker and the fallback.

### 2. The provider usage meter silently goes stale, and routing trusts it
- The Codex usage probe failed every time with `spawn: Could not cd to ~/.aiur/w/its-everdred/open-game-maker/codex-usage-probe-NNNN` (it never creates its own cwd).
- `aiur-main usage` showed codex `stale 102464623ms` (28 h), and `unknown` after a restart.
- Recorded earlier: after every Codex weekly reset the meter stays stale until a daemon restart, which keeps dispatch off Codex.
- Question: how does routing treat stale or unknown meters, and should a stale meter block, warn or be ignored?

### 3. `main_watch` calls main green when it has no verdict
- `merge_policy.main_watch.on_red: dispatch_fixer` was enabled at 07:08Z.
- Main CI failed on 7f0f45dc (run 49492731483, 08:43Z). A newer push had already superseded it, and its run was only pending. `aiur-main status` said `main=green (push) sha=593d0eb1`, and no fixer was filed.
- The repo's ci.yml concurrency keeps one running main run plus one pending, so each merge cancels the pending one: 16 of the last 25 main runs were `cancelled`. Under steady merging, main almost never gets a verdict, and the watcher reads that as green.
- Filed: aiur-team/aiur#9052.

### 4. Fixer tickets have wrong facts and duplicate human work
- When `dispatch_fixer` did fire (#3070 for bed855f6, then #3073 for d1970e27), the ticket had wrong facts:
  - "Last green: e5302ae2" was a cancelled run.
  - It named the wrong suspect PRs (#3065/#3054; the cause was #2763).
  - It listed no failing tests.
  - It said "Reproduce: mix test" in a pnpm repo.
- Both times a human-directed fixer already had the red, so the fixer ticket was a duplicate that had to be closed by hand.
- Missing: check for an open `main-fix` PR or claim before filing.
- Filed: aiur-team/aiur#9053.

### 5. Dispatch races and label state
- `github.dispatch_authorization.ambiguous: issue had no agent:* state label at dispatch time` fired on #3067 seconds after it was filed and `--todo`'d by our `file-ticket.sh`. It retried and recovered, but it is a race between label write and poll.
- Status showed stale tracker reads: `tracker_observation stale reasons ["read_timeout"]`, and `GitHub dependencies unknown (blockers_not_observed)` on many queue items.
- Recorded earlier (OGM CLAUDE.md, still listed as standing workarounds):
  - `orphaned_claim` after restarts (fix: remove `agent:in-progress` and `--todo`, sometimes a second restart).
  - `latched_lifetime` after 80 dispatches (fix: `reset-budget`).
  - `claim_released` / "tracker retry exhausted" on a GitHub 504 during a tracker write, which moves even a draft to ci-wait.
  - `max_agent_duration` pauses with nothing resuming them.
  - `executor-answer` stuck `dispatch_pending` and never delivered.
  - Workers in `agent:ci-wait` take no turn, so review asks sit unread.
  - Workers loop "no work remains" turns and hold slots.
  - Config cap edits sometimes don't apply (only `set max-agents` takes).
  - `timeline_unreadable` above 512 KB of issue history.
- Please check which of these still reproduce on current main, and which are fixed.

### 6. Restarts and supervision escape resource limits
- `executor/aiur-restart.sh <checkout> restart --keep-agents --no-build` took 92 s (`HANDOFF ... gap=92614ms`).
- It launched the daemon's tmux server from the caller's cgroup, so the core daemon and all its workers ran inside the Executor's own Claude service, with no CPU or memory caps, instead of `ogm.slice`.
- With 5 core and 6 games workers, each running pnpm, tsc and Playwright, host load reached 139–165 (12 cores), killed the Executor session twice, and threatened a game server on the same host.
- aiur's AIMD/PSI envelope did not prevent this. Worker count is the wrong unit, because one worker's subprocesses can use 5 cores.
- The tmux pane supervisor respawns a killed BEAM within seconds, so only `aiur-main stop` stops a daemon.
- `aiur-main stop --help` performed a real stop instead of printing help.

### 7. The CLI under load and its ergonomics
- `aiur-main status` regularly exceeded the 10 s RPC timeout, and once 120 s under load. Most calls needed `AIUR_CONTROL_RPC_TIMEOUT_SECONDS=90–120`.
- Queue subcommands are inconsistent:
  - `queue release <name>` fails with `invalid ticket ID`; the form is `queue release --queue NAME`.
  - `queue set <name>` takes a positional name.
  - `queue release --help` prints only the generic "queue expects show, add, ..." line.
- Queues held on purpose by the operator still show `STALLED >1h with free slots`.

### 8. There's no first-class "drain" mode
- Our rule: freeze new work when main is red, when more than 12 non-draft PRs are open, or when more than 3 conflict. While frozen, drain (rebase, fix, merge on green), then release queues in priority order.
- aiur has no native form of this. We held about 20 build queues by hand, and lifting meant releasing them one at a time, which failed on the syntax above.
- `agent.overlap_hot_paths`, `build_queue.max_active_sets` and an open-PR conflict cap (#9049) are the related features.

### 9. Several merge pollers and a shared GitHub budget
- Core had three landers at once: `automerge.sh`, `ship-on-green`, and the Executor's own merge-watch, plus aiur's landing_watcher.
- The 5,000/h GitHub REST limit ran out at about 06:30Z, shared by the daemons, agents and scripts. aiur's budget broker only governs aiur's own calls.
- Separate work: a batch lander (OGM #3067) that lands PRs through one protected path.

## What did work
- Config hot-reload applied `on_red: dispatch_fixer` within a second.
- `--todo` dispatched within seconds once the backend was healthy.
- Codex sessions started within 5 s after the skills fix.

## Research questions
1. Where in the state machine can a ticket enter a state that nothing automatically leaves (`agent:error`, `claim_released`, paused by duration, ci-wait with a pending review)? For each one, what event should move it on? Draw the state graph from the code (`src/lib/aiur/...` orchestrator, agent_runner, tracker writes) and mark every terminal or operator-only edge.
2. What should a backend-level failure (same error, same backend, N tickets) do: pause the backend, fail over to the next priority entry, alert once? What exists today?
3. How should main health be computed when runs get cancelled or superseded? What should "red" mean for `dispatch_fixer`?
4. Can daemon launch guarantee its cgroup (a systemd-run scope, or refusing to start outside the configured slice)? Can admission count worker subprocess load (cgroup CPU or PSI per worker) instead of worker count?
5. Which recorded-earlier failures in problem 5 still reproduce on aiur main f27f959a or later? Give a repro or a "fixed by <PR>" for each.
6. What would a built-in drain mode look like, and how does it interact with build queues and `start_on`?

## Constraints
- Read and reproduce only. Don't restart, stop or reconfigure the NUC daemons, and don't touch Kevin's daemon 5c1b32aea9.
- File fixes as aiur-team/aiur issues or PRs through the normal ticket → PR → merge queue flow. No local pins or cherry-picks.
- Already filed or in progress: #9051 (account model preference), #9052 (main_watch verdict), #9053 (fixer ticket quality), #9054 (surface Codex start failures). Extend these; don't duplicate them.
