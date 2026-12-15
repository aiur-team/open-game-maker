# aiur operational lessons from the NUC (not in the brief)

Each lesson: what we learned, the evidence, the date, and the source.
Lessons the brief already states in full are left out. Where a fact also sits in a committed OGM doc, that path is given as "also in".

Source shorthand:
- `handoff` = `~/.aiur/repo/its-everdred/open-game-maker-2000/executor/handoff.md` (777 lines, not in git)
- `swap` = `executor/aiur-release-swap.md` in the same folder
- `ledger` = `~/.local/state/ogm/aiur-incidents.jsonl` (see `incidents.md`)
- `alerts` = the two daemons' `*.alerts.ndjson` (see `alerts.md`)
- `driver` = `~/.local/state/ogm/codex-driver/` (see `codex-driver-runs.md`)
- `mem:<name>` = the Executor's memory file `<name>.md`
- `docs/…` = a file in the OGM checkout that is untracked or has uncommitted edits
- `scratch` = the Executor scratchpad `~/.local/state/ogm/scratch/`

## 0. The NUC was not running aiur main on 12-15

- **The live release was b647ed64a8, built 12-06, not f27f959aa6.** The brief says the NUC ran f27f959aa6.
  - Evidence: `~/.aiur/ogm-release/AIUR_BUILD_STAMP` has `source_sha=b647ed64a8…`, `built_at=2026-12-06T19:49:47Z`. `aiur-main` runs `~/.aiur/ogm-release`. f27f959aa6 sits staged in `~/.aiur/ogm-release-next`, built 2026-12-15 08:05Z, never swapped in. The merge-bottleneck report (in `reports/`) also read "running release b647ed64a8" from both daemons' status at 06:40Z. The PC daemon did run f27f959aa6 (ledger, `dispatch_capacity_sample_unavailable`).
  - Meaning: every 12-15 defect in the brief should be checked on main. Some may already be fixed. Also, the "only aiur main" rule (Kevin, 11-27) drifted by 9 days with no alarm. `aiur-keep-current.sh` built the new release but did not swap it.
  - The `aiur-main` launcher's header comment still names release 191c6493d (11-29). Nothing reports the running sha in one place.
  - Date: 2026-12-06 to 2026-12-15.

## 1. Dispatch and ticket states

- **Dispatch and `resume` can ignore GitHub's native blocked-by links.** "`resume 1273` STARTED a worker despite its open blocker, and 1274 dispatched while blocked by open 1273." The same day og #1236 was correctly declined as `dependency`. 2026-12-03. handoff (games lane cycle 11, core lane cycle 9).
- **aiur reported a ticket blocked by itself.** "#2061 is now blocked by #2061"; GitHub listed only #2939. 2026-12-14. ledger.
- **Optimistic dispatch before a blocker merges burns the no-op cap.** og #1401 was "dispatched 4 times with no work (agent:error) before its core fix could land". There is no "wait for PR X to merge" state. Workaround: pause a ticket as soon as its core bump is requested. 2026-12-03/04. handoff; `docs/meta/2026-12-04/ops-c25.md` (local edit).
- **A merged intermediate PR is read as "ticket done", and work in flight is dropped.** #1450 went back to human-review "because old PR #1484 had merged". core #2016 went to human-review ("PR #2021 merged, last turn changed nothing") while its worker still waited on a replay. og #1858 the same, with an uncommitted fix and test in the workspace. 2026-12-03, 12-06, 12-14. handoff; `docs/meta/2026-12-06/ops-c36.md` (untracked); ledger.
- **The merged-PR-in-human-review state is the most common stuck state.** `unstick.py` rule 3 nudged 65 tickets 460 times in 9 days. The alert feed has 209 alerts for the same family (merge terminal write failed, closing evidence missing, reconciliation failed, human review without PR, terminal ci-wait). 12-01 to 12-15. `incidents.md`, `alerts.md`.
- **aiur re-closes a ticket the operator reopened.** core #2110 was "re-closed by aiur at 10:04Z (agent:done, no PR, 3 min after c35 reopened it; same aiur behaviour as #1235 on 12-01)". 2026-12-06. `docs/meta/2026-12-06/ops-c36.md` (untracked). Also in `docs/research/2026-12-06-duplicate-work/README.md`.
- **Host-only tickets loop no-op turns,** because no PR can ever appear. "#1741 closed as done: the host-only work … has no PR, so aiur looped no-op turns on it." 2026-12-02. handoff.
- **Requeue a ticket with no PR as `agent:todo`, never `agent:rework`.** Rework makes a fresh thread hunt for a PR, run "rework-only" and raise a blocking Command. #1451 (12-03), #1896 (12-06). handoff; `docs/meta/2026-12-06/ops-c35.md` (local edit).
- **A ticket with no `agent:*` state label is skipped silently.** og #1272 "had no agent state label after an orphan release, so dispatch skipped it as invalid_issue". `--todo` answered "queued 0 ticket(s)" (rc=1), so og #1012 and #1390 sat with `agent:queued` and no state; the same call worked minutes later by hand. `unstick.py` saw "queued 0" 17 times. 2026-12-03/04. handoff; `docs/meta/2026-12-04/games-ops-c24.md` (untracked); `unstick.log`.
- **The daemon's state cache drifts from GitHub labels.** core #1334 was `agent:todo` on GitHub while the daemon held it as human-review for 34 min. #1772 showed `stale_claim` and `resume` was refused ("already claimed for dispatch"). 2026-12-02, 12-06. handoff; `docs/meta/2026-12-06/ops-c35.md`.
- **Dead claims count as running workers.** "core 09a3d005 had zero live worker processes while status claimed 5/7 and dispatch sat stalled on retry_poll". One orphaned claim stalled the whole dispatch cycle (`retry_poll tracker_task_timeout`, aiur #8550). 2026-12-02. handoff. Also in `docs/meta/2026-12-02/1615.md`.
- **A paused worker keeps its slot.** After a `resume` answered "outcome unknown", status showed "paused reservation 1/1". aiur #8634 was meant to fix this. 2026-12-03/06. handoff; `docs/meta/2026-12-07/ops-c40.md` (untracked).
- **Queue rank neither reserves nor preempts slots, and a queue hold blocks `resume`.** "resume refused :build_queue_hold" (core #1772). 2026-12-03/06. handoff; ops-c36.
- **Admission gates use crude thresholds.** Core was gated "on free memory (1.8 GB free, threshold 2 GB)" with 10 GB available and 23 GB swap free. Dispatch stopped at 97 % disk with 141 GB free. 2026-12-04, 12-06. `docs/meta/2026-12-04/ops-c25.md`, `docs/meta/2026-12-06/ops-c35.md` (local edits).
- **The session cap bound the fleet while the CPU had room.** "AGENTS 7/7 bound by session max_concurrent_agents=7 while cgroup CPU PSI was ~19 %." 2026-12-02. handoff. (The opposite of the 12-15 overload in the brief: one fixed number is wrong both ways.)
- **A fresh daemon may never dispatch.** The PC daemon on f27f959aa6 sat at envelope 1, "waiting for first fresh pressure sample"; PSI and load fallback both unavailable. 9 tickets authorized, 0 agents after 25 min. 2026-12-14. ledger; `reports/pc-delegate.log`.
- **`model_fallback_waiting` declined 970 games dispatches in 5 hours.** 2026-12-14 16:39Z to 21:59Z. alerts.
- **The dispatcher stalls at `:ci_poll` while a long local CI run is in flight,** and a watchdog restart then kills that run ("which is what happened to 1395 on 12-03"). The alert feed shows 199 `cycle_stalled` alerts since 12-12 (`:dispatch_poll` 119, `:ci_poll` 44). 2026-12-04 to 12-15. `docs/meta/2026-12-04/ops-c25.md`; alerts.
- **Quiet holds.** A local GitHub hold refused `resume 1764` "with real quota free" (aiur #8504). The games daemon declined og #449, #1249, #1206, #1150 and #60 as `unauthorized`. An `actor_budget` hold refused rework and resume. 11-20 to 12-03. handoff. Also in `docs/meta/2026-12-02/0115.md`.
- **Mapped skills over `preload_max_bytes` block dispatch, and old workspaces miss new skills.** "#1502/#1504 … 99,976 B > 98,304". 308 "Mandatory skills … not installed" alerts, because skills were copied only at `after_create`. 2026-12-03/06. handoff; ops-c36. (The brief covers the 23 h silent pause; this adds the stale-workspace cause.)

## 2. Daemon lifecycle and upgrade

- **`restart --keep-agents` fails its handoff preflight under load, and the fallback orphans workers.** "did not answer the handoff query within 10s" at load ~45; the plain restart orphaned 5 tickets. On games, "handoff adopted 0 with fallback 1 (#1236 snapshot_timeout)", the third time. Workaround: `AIUR_CONTROL_RPC_TIMEOUT_SECONDS=90`. 2026-12-03. handoff. Also in `docs/meta/2026-12-04/core-ops-c22.md`.
- **Boot misses its 120 s readiness window under load and still logs "started".** The games daemon was down 16 min. A retry reused the first attempt's scope name ("already loaded") and left core stopped 8 min. Workaround: `AIUR_NODE_GRACE_TICKS=3000–4000`. 2026-12-03. handoff.
- **A restart lands in the caller's cgroup.** "Both daemons now run in gnome-terminal scope vte-spawn-…"; later "Both BEAMs now live in ogm-auto-update.service's cgroup (no memory/CPU cap of their own)". Two more cases for brief candidate 4. 2026-12-02. handoff.
- **A daemon grows without bound and starves its own workers.** Games BEAM at 7.4 GB after 14 h; the shared slice throttled every Codex worker for an hour; the daemon ignored SIGTERM for 90 s. A paused daemon used a full core. 2026-12-11/12. ledger.
- **A supervised child stays down for days.** `Aiur.TicketLedger.ReasonLabelRetirement` DOWN in 87 alerts over 12-12 to 12-15 ("SUPERVISION 220/221"). 2026-12-12 to 12-15. alerts.
- **In-daemon stores time out and kill tickets or the BEAM.** "core BEAM died after Ownership.Store timeouts erred 7 tickets" (aiur #8509/#8513). `workspace-recover` refused every leaked ownership; only a restart cleared them. 2026-12-02. handoff. Also in `docs/meta/2026-12-02/0815.md`.
- **The queue store can come up unavailable after boot** (`store_unavailable`). Fixed by hand-editing `queue.json`; real fix aiur #8609 / PR #8612. 2026-12-03. handoff.
- **A label from another instance crashed the orchestrator.** "aiur main 8ebb714e2 crashes the orchestrator on foreign-instance labels" (the PC's `pc:*` labels on the same repo). 2026-11-28. handoff.
- **Both control paths for the cap fail at times.** `set max-agents 3` failed ("node is running") at load 122 while a config hot-reload worked (12-08). On 11-14 it was the other way round. `set max-agents` is session-only and lost on restart. ledger; swap; CLAUDE.md.
- **Release swap facts.** The instance key is `sha256(realpath project root)[:10]` from the cwd, so `aiur-main` from another folder targets another instance. `restart` has no hook between stop and start, so a swap needs stop, rename and `--bg`. `--keep-agents` does not survive a swap: agents are reaped and re-dispatched from labels. Builds take ~8 min incremental, 95 min cold at load 60. A build in a transient unit fails in 5 s without PATH. A waiter on an old `== DONE` marker sat on a finished build; a blind swap moved the live release aside; a loop pass consumed the staged build so a newer sha never got built. 11-16 to 12-03. swap; handoff.
- **`status` says "NOT ON MAIN" on main builds** ("209", "249", "331 commits ahead"). 12-02 to 12-14. handoff. Also in `docs/layers.md`. Together with lesson 0: the build line is wrong in both directions.
- **A full disk kills both daemons, and the first symptoms point elsewhere** (`github_budget_broker_unavailable`, stale claims). Trashed workspaces held 2.3 TB of old asset inodes. New workspaces are 2–6.5 GB each and wrote 36 GB in ~6 h. 11-08, 12-06. mem:disk-full-trash-assets; ops-c36.
- **Restarts from ssh or `systemd-run` lose the login PATH:** "every agent start exit 127"; 3 tickets to error, ~40 min lost. 2026-11-21. mem:restart-with-login-env.

## 3. Workers, sandbox and workspace

- **A reused workspace is never refreshed.** `after_create` does not run on reuse, nothing is fetched, and the branch never moves to the PR head. og 1520 was 188 commits behind main. 2026-12-09. `reports/codex-driver-2026-12-09/workspace.md`.
- **Repo hooks drop aiur's branch choice and hide install failures.** Both repos' hooks ignore `AIUR_TICKET_BRANCH` and hardcode `aiur/<n>`; the og hook swallows `pnpm install` failures. 2026-12-09. Same source. (Partly the repos' own fault; aiur could validate.)
- **A repo hook that wipes `.claude/skills` deletes the skills aiur installed there** ("In #1270's workspace that deleted aiur-agent/ce-*"). 2026-12-03. handoff.
- **How aiur actually runs Codex (code facts at b647ed64a8).** `codex app-server` over JSON-RPC, not `codex exec`. A failed `thread/resume` falls back silently to a clean `thread/start` (`handshake.ex:67-71`). The prompt carries the issue body only; comments are never inlined. "Done" is the worker's own state move. 2026-12-09. `reports/codex-driver-2026-12-09/aiur-codex-worker.md`. This is the coupling map directive 1 asks for, for the worker side.
- **Decisions posted only as comments never reach a running or resumed thread.** The #1451 worker looped "awaiting #1663" into the no-op limit after the decision was posted. 2026-12-03. handoff.
- **A fallback backend sticks to the ticket.** A ticket that started on Claude keeps the Claude thread on `resume`; only a fresh thread returns it to Codex. `redispatch --backend claude` does nothing without a live worker. 2026-11-27, 12-06. handoff; ops-c36.
- **Cross-repo work fails at push.** A core ticket's worker could not push to open-games ("aiur refuses"). 2026-12-02. handoff.
- **Workers can push onto an approved, queued PR** ("#8752's worker pushed 2 unreviewed commits onto an approved, queued PR"). 2026-12-06. handoff. Also in `docs/research/2026-12-06-state-of-ogm/README.md`.
- **Codex binary drift crash-looped workers.** On the PC, `npx --prefer-online` pulled codex 0.177.4 without its platform package ("Missing optional dependency @openai/codex-linux-x64"); 35 jobs lost. The Codex twin of the brief's pinned Claude binary. 2026-12-12. handoff.
- **Codex stalls at start under the driver too.** 6 driver runs hung with an empty event stream on 12-12/13, 3 of them within 8 minutes. Same shape as the 12-15 aiur outage, 3 days earlier. driver.
- **The skills-dir problem was visible for days.** 780 "failed to load skill …/.claude/plugins/cache/…" errors in 187 of 199 driver runs from 12-11. The Codex account's skills dir reached into the Claude plugin cache. driver.
- **Concurrent runs on one Codex account home lock its thread store** ("database is locked", "pool timed out"; 594 lines in 24 runs). Resume depends on that store. 12-11 to 12-13. driver.
- **A killed run writes no exit marker.** 5 driver runs died mid-turn and left no `exit` file; only the 90-min idle rule caught them. driver.
- **The events API is too fine-grained for the app.** Every streamed token is its own `assistant` event under one msg_id; 50 events covered ~90 s. An operator message reached the worker only at a checkpoint, ~2 min later. 2026-11-28. `docs/plans/2026-11-30-qa-launch/ticket-chat-proof.md` (untracked; not copied, it contains an account email).
- **The OpenRouter backend's bwrap binds only the workspace.** Symlinks out of it dangle, so workers built stand-ins instead of using real assets. No config key adds binds. 2026-11-06/07. mem:openrouter-sandbox-workspace-only.

## 4. Commands, CLI and decisions

- **"Outcome unknown" is not only a queue problem.** `rework` and `resume 2144` also answered it under load. 2026-12-03, 12-06. handoff; ops-c40.
- **CLI stdout mixes logger lines with the result.** `retry.sh` kept `tail -1`, which was "[warning] Codex probe failed for codex: :port_closed"; the real rework result was lost and og #1410 was never reworked. 2026-12-06. `docs/meta/2026-12-07/ops-c40.md` (untracked).
- **Queue writes can drop items.** "#1450 and #1772 each dropped out of kevin-order once during these queue edits." Core #2834 and og #1840 dropped out of every queue on 12-14 and had to be re-added. `queue show` read `writes_paused` while writes still landed. 12-03, 12-14. handoff; `reports/queue-reorg-2.log`.
- **`queue add --rank` sets the queue's rank, not the item's;** use `--at`. 2026-12-03. handoff.
- **Per-account usage already exists.** `aiur-main accounts` lists each login with weekly and remaining percent and freshness. Only the provider summary is "worst of N". The gap in brief candidate 10 is defaults and dashboard, not data. 2026-12-08. mem:aiur-per-account-usage.
- **Decision delivery times out.** 44 `decision-delivery-act` alerts ("remains actionable after decision_dispatch_timeout") on 27 tickets, 12-12 to 12-15. alerts.

## 5. Merge and landing

- **A batch lander needs a conflict rule.** og-batch dropped whichever conflicting PR came later, so #1489 went to "next batch" twice while #1480 ran red each time. Held tickets must be excluded from both batch selection and red-batch rework. 2026-12-06. `docs/meta/2026-12-06/ops-c35.md`.
- **A lander that holds its lock through publish starves others.** The core bump was deferred 3 times in 2.5 h. 2026-12-03. handoff.
- **Auto-rework on red CI misfires where hosted CI is not the gate** (open-games; added in aiur cc6861bb95). 2026-12-03/06. handoff; ops-c36.
- **aiur keeps arming auto-merge on repos that forbid it.** 81 `agent_review_unarmed` alerts ("PR node id missing"); GitHub refused 26 arm attempts with "Auto merge is not allowed for this repository". 12-03 to 12-15. alerts; `../ogm-merge-bottleneck-report.md`.
- **`local_merge_queue` is incompatible with a hosted required check.** It "refuses incompatible GitHub required-check or queue rules", so core's hosted `required` rule rules it out. The brief asks whether it batches and bisects; the report says it "tests one PR per lane candidate". 2026-12-15. `../ogm-merge-bottleneck-report.md`.
- **A batch lander's direct fast-forward is refused by a PR-only ruleset.** core-batch pushes the tested tree with a lease after hosted `required` passes; ruleset 26376924 requires a PR and has no bypass. Strict base freshness is off. 2026-12-15. `reports/core-batch-pilot.result.md`, `reports/core-batch-cutover.md`.
- **Runners, not landing, were the limit once main was green.** Green-to-merge median 1.6 min; one job queued 143 min; GitHub allows ~20 concurrent jobs and each run is 11 jobs. 2026-12-14/15. `../ogm-merge-bottleneck-report.md`, `reports/merge-unblock.log`.

## 6. GitHub budget and accounts

- **The shared GitHub budget causes the most alerts.** About 2,000 alerts in 14 days carry a `:shared_budget` local hold; 202 core tickets had a wake fail after 5 attempts. 12-01 to 12-15. alerts.
- **One aiur caller runs over its own ceiling.** `pull_request_changed_paths` at 1,050–1,108 points/hour against 1,000; 486 alerts. Core quota hit 0 of 5,000 six times. 12-04 to 12-15. alerts.
- **A daemon falls back to a dead token without saying so.** The PC daemon used a `.env` token that returned 401; CI readiness returned 403. Moving to App auth fixed dispatch authorization. 2026-12-14. handoff; `reports/pc-delegate.log`.
- **CI readiness is never ready without an operator-only token,** and says so 136 times instead of once. 12-12 to 12-15. alerts.

## 7. Alerting

- **Critical severity on a benign case.** 33 `attribution_check_failed` alerts (critical) on merges with no recorded merger login, each "not a detected unauthorized one". alerts.
- **A third of the feed is a heartbeat.** `system.ci.runner_queue` is 5,113 of 15,244 alerts and always says 0 queued. alerts.
- **A merge-count metric cannot see a dead fleet.** Core merged 44–52 PRs per 24 h through the 9.5 h outage. Count running agents per daemon too. 2026-12-15. `velocity.md`.

## 8. Direction recorded by the owner and peers

- **Rewrite direction (Kevin, 12-03).** Carve out one component at a time, no big cutover. Defer to Gas City / Beads designs for states and claims. Keep aiur for Commands with media, chat and voice, spend caps, usage, skills by label and rework delivery. New aiur builds soak on aiur's own fleet before the game fleets get them. mem:rewrite-direction-incremental. Directive 1 should fit this.
- **Ranked standalone pieces (sent 12-09).** Ship as components: (1) worker launcher, (2) per-account usage meter, (3) turn supervisor with timing records, (4) account router, (5) decisions/Commands, (6) a reliable blocked-by reader. Skip: the label state machine, the dispatcher, AIMD and queue promotion. handoff.
- **PC-Aiur recommendations (12-06).** Stop aiur dispatch while Codex is under 10 %. After the second rework of a mechanism, delete or simplify it. Keep an Executor review before merge ("PC proves, NUC promotes"). handoff.

## 9. From the Executor scratchpad (`scratch`)

Paths are relative to `~/.local/state/ogm/scratch/`. `allsrc.txt` is a pasted-together Nov 1–29 incident retrospective (sections F1–F10). November facts may be fixed on main; not checked.

### Orchestrator and dispatch
- **Orchestrator stalls come from a global lock and serial file I/O on the tick path, not memory.** 24 h to 12-10 06Z: 297 `orchestrator.unresponsive`, 151 `cycle_stalled`, 650–2,010 s unresponsive per hour, max 421 s. 37 % of stack samples in `Aiur.Listener.Spec.status/0` (`:global.trans` plus `Application.app_dir` every tick). `:file_server_2` always had 5–10 queued messages, fed by `/proc` scans (BackgroundCpu, AgentResourceGuard, Guardian.Reaper) and a YAML re-parse of alert config per alert. Raising CPU weight 30→300 did not help. 12-09/10. `aiur-defect-games-stall.md`.
- **The daemon is starved by its own workers in its cgroup.** Dispatch stopped ~45 min on 12-04: 93 processes in the daemon's unit, cpu.pressure full avg60 49 %. QueueProvenance re-reads the whole ndjson on every label decision. Ask: `agent.nice` or a per-worker sub-cgroup. `c28-aiur-starve.md`.
- **One worker's WebKit (6.8 GB) in the daemon's slice took the daemon down** (`:noconnection` twice); killing that process fixed it. 12-04. `webkit-cap.md`.
- **An events-export reader replaying from 0 held the games daemon at ~205 % CPU for hours;** every control RPC timed out. 11-28. `api-replay.md`.
- **Boot hang** (budget broker / BuildQueue plus journal replay) stalled both daemons ~2.5 h (aiur #8264, #8270). 11-28. `allsrc.txt` F5. **A BEAM segfault in a dirty CPU scheduler** killed a daemon (#8095). ~11-21. `liaison.md`.
- **The AIMD envelope restarts at 1** after every restart (core 1/7 at load 15). 11-30 to 12-05. `aiur-no-executor.md`.
- **"Free slots, ready tickets, nothing starts" has many causes:** stale CPU sample (#8676), a low-ranked queue member blocking spare slots (#8678), a dead claim's label picked every cycle for 5 h (#8718), claim churn burning the lifetime budget silently (#8720), snapshot timeout (#8656). 12-03 to 12-05. `voice-handoff-2026-12-05.md`, `voice-handoff-2026-12-07-everdred.md`.
- **A missing writable root in config silently stopped the PC daemon dispatching for 3 h** (#8177). 11-27. `allsrc.txt` F5.
- **Silent holds.** `design_required` held 4 P1 tickets 6 h with no event (11-30) and appeared in 13 unstick lines 12-06 to 12-09 (aiur #8886). `priority:0` ranked behind every P1 (#8279). An epic dispatched a worker after an `agent:rework` label was added. `aiur-no-executor.md`, `core-triage-2026-12-09.md`.
- **Label prefixes no running daemon owns strand tickets:** 10 `pc:*` tickets sat for days while the PC daemon was stopped. 12-01. `aiur-ledger.md`.

### States nothing leaves
- **Non-blocking Commands still idle the fleet;** it emptied 4 times in 24 h (#8062). 11-20. `allsrc.txt` F3.
- **aiur refuses human-review with `:no_open_pr`,** so a ticket whose PRs all merged sat in ci-wait 31 h (core #1223). 12-01. `ledger-sweep.md`.
- **A stale park marker survives label edits;** there is no unpark command ("resume it explicitly to clear the park marker", `--todo` "kept 1 in flight"). 12-01. `aiur-park.md`.
- **Merged tickets "waiting for prod verification" cycled to ready every 5–10 min until the 80-dispatch cap froze them** (fixed by #8727). The no-change cap false-errored healthy waiting workers 5 times (#8728, then #8741–#8747). 12-05/06. `voice-handoff-2026-12-05.md`, `state-of-aiur.md`.
- **Rework, resume and retry skipped the open-blocker check** (#8606, #8610). `voice-handoff-2026-12-05.md`.
- **While aiur is paused, `rework` records the reason and starts nothing,** and `aiur-main` calls hang ~60 s. About 36 reworks were copied by hand into a PC queue file on 12-12. `aiur-asks/single-claim-multi-host.md`.
- **Constant CI red made ci-wait tickets rewake every ~9 min and burn tokens** (stopgap: 120-min rewake, #8098). 11-21. `liaison.md`.
- **The 512 KB timeline cap cuts the newest events,** because the timeline is read oldest-first; the newest `agent:todo` event is what gets dropped (fixed by #7973). `aiur-brief-3.md`.

### Workers and restarts
- **The Codex liveness probe killed healthy silent workers ~90 times an hour,** each kill counting toward the 80-dispatch cap (#7963). 11-10. `aiur-brief.md`.
- **aiur-claude crashed on an async pipe error and hid the cause: 10 of 19 Claude starts failed** (aiur-claude #20). OGM's updater then downgraded the fix. 12-05. `voice-handoff-2026-12-05.md`.
- **Keep-agents restart fell back silently to a plain restart and killed workers** (#8736, P1, open); earlier it sometimes left the daemon stopped (#8657). Adopted workers dropped to `orphaned_claim` minutes later on every restart 11-09 to 11-29 (#8066, #8268). `voice-handoff-2026-12-05.md`, `allsrc.txt` F3.
- **A watchdog's `timeout 300` around `restart` killed a daemon mid-restart** (a stalled daemon takes ~4 min to stop). Restarts need one atomic owner. `allsrc.txt` F2.
- **Crashed workers' core dumps filled the disk** and failed the handoff's clean-tree check (#8729). A new error-reason shape crash-looped the daemon on 11-28. `voice-handoff-2026-12-05.md`.
- **Worker-spawned build servers outlive their workers by hours** (4 ORPHAN-SERVER lines 12-05; a 3-day-old `vite preview` caused 59 failed captures). No reaper for detached children. `aiur-replies.md`, `allsrc.txt` F2.
- **Model and effort don't apply on resume** (#7947). Skills under `skills/` were never mapped; only `.claude/skills` loads. `allsrc.txt` F1.
- **The push guard refused every push** ("cannot inspect competing repository context"), and the worktree guard refused to clean a worker's own revert worktree. 12-05. `aiur-replies.md`, `body-1484.md`.

### Landing, budget and accounts
- **aiur cancelled its own CI runs on reworked PRs and never re-ran them: nothing merged for ~5 h** (fixed by deleting the code, #8649). While main was red, approved PRs silently lost auto-merge (#8706, #8709, #8710). 12-03. `voice-handoff-2026-12-05.md`.
- **Conflict cost:** 29 of 136 open core PRs conflicted on 12-12; median implementation run 12.5 min, median hosted CI wait 211 min. PRs 9046 (overlap-aware dispatch) and 9047 (cross-host claim ledger) merged 12-13, but their config follow-ups were not done. `aiur-asks/overlap-aware-dispatch.md`.
- **GitHub budget history:** actor budget ~4,389 vs 3,000 calls/h (11-17); orphaned lease renewers held a `pulls` lease 30+ min (#8108/#8109); the broker's SQLite was corrupt fleet-wide (11-26); transient holds sent 3 tickets to `agent:error` (11-27); blocker re-reads were most of the hourly budget until #8456 cut them 78 % (12-02). `allsrc.txt` F5/F8.
- **A signed-out Claude login failed silently all week** (70, then 148 failed probes, no alert). `state-of-aiur.md`.
- **A usage floor idled the games fleet with a fallback available:** 137 inbox lines 12-05 to 12-08 show `AGENTS 0/6` on a 5 % Codex floor; it moved to Claude only after a manual swap. `aiur-replies.md`.
- **Count caps misfit load:** 30 agents drove load to 84–89 while 20 agents sat near 20 (#8050, #8135 unqueued). `aiur-shares.md`.

### Operator interface
- **`operator.notify.*` was never an exported topic** (422 `topic_not_exported`); OGM's notifier logged 10,131 errors and nothing reached the phone (#8034, open). Part of why operators don't use aiur's notify and listen (brief candidate 8). 11-24. `notify-body.md`.
- **The control API admits only module-qualified calls,** with an error that gives no hint (`not_allowlisted`). 12-10. `pr.md`.
- **Queue add crashed** with `{:badmap, nil}` in `BuildQueue.ListCommands.record_existing_markers/4`. 11-26. `aiur-asks-2026-11-26.md`.
- **Command media must sit under the aiur log root or `~/.aiur/w`** (`artifact_path_outside_root`). **Cross-repo blockers can't be declared** (#8129). `ledger-sweep.md`.
- **The start API dispatched before the host could set a spend cap** (#8711; fix #8780 landed 12-08, after the NUC's 12-06 build). It blocked OGM work for over a week. `body-1484.md`.
- **Executor-routed Commands waited 33–76 min,** answered only by the hourly pass. `aiur-no-executor.md`.

### Release, disk and baselines
- **A built release sat unswapped 29 times in the inbox (AIUR-SWAP-UNMARKED, 12-06 to 12-08)** because no SAFE mark existed; the soak verdict was relayed by hand. Supports lesson 0. `aiur-replies.md`.
- **Earlier pins:** a pin built from unmerged PRs (#8059–#8066) sat 83 commits off main; auto-update once swapped it back and lost 6 worker sessions (11-11). `allsrc.txt` F1.
- **`~/.aiur` held 1.76 TB on 11-30 (1.46 TB workspaces, 218 GB trash).** aiur has no retention config; the ask was never filed. `aiur-retention.md`.
- **Baselines (2 weeks before 12-03):** creation-to-merge median ~10 h core, 23 h games; tickets waited ~4 h per hour of work; core's biggest delay was dispatch, games' was gates. Gas City round 1: dispatch-to-merge 1.5 h aiur vs 4 h Gas City (unequal hardware). `voice-handoff-2026-12-05.md`.

### aiur issue and PR numbers in the scratchpad but not in the brief
Fixed: #8606, #8610, #8609, #8616, #8617, #8620, #8641, #8649, #8656, #8657, #8571, #8676, #8678, #8706, #8709, #8710, #8718, #8720, #8727, #8728, #8729, #8740, #8743, #8746, #8747, #8749, #8751, #8754, #8456, #8109, #8268, #7973, #7970, #7972, #8164, #8780, PR 9046, PR 9047, aiur-claude #17 and #20.
Open or unknown at the time: #8736, #8752 (unfiled), #8705, #8062, #8098, #8095, #8096, #8100, #8104, #8114, #8016/#8017, #8066, #7963, #7964, #7947, #8034, #8129, #8135, #8050, #8115, #8176, #8177, #8180, #8264, #8270, #8279, #8886, #8711, #8052, #8118, #8550, #8634, #8504, #8509, #8513.
