# What five weeks of hourly meta-improve passes say about running aiur (2026-12-15)

The final synthesis of the OGM Executor's hourly `meta-improve` logs, 2026-10-30 to 2026-12-07. It ranks the problem classes those passes kept finding while running aiur fleets, says what was tried and what held, names the aiur component that would remove each class, and judges the meta-improve loop itself.

Read it after `aiur-research-brief-v2.md`. The brief already holds the 10 feature candidates (C1–C10 below) and the survey of 1,078 workaround scripts, so this document links to them rather than repeating them. `nuc-findings/` holds the counted evidence for 12-01 to 12-15 (alerts, incidents, `unstick.py` actions).

## Summary

- **Sources:** about 545 log files under `docs/meta/` (hourly passes, then ops-lane cycle logs from 12-03), plus the request audit of 11-26 and the aiur fix verification of 12-01. The project rules that the passes wrote back (`CLAUDE.md`, 41 dated lessons, 42 KB; `.claude/skills/gm/SKILL.md`, 28 dated lessons, 26 KB) count as evidence of what recurred.
- **The dominant cost is tickets in states that only an operator can leave.** The same traps came back for five weeks: a merged PR left in human-review, ci-wait with no turn, error after retries, orphaned claims, latches. The `unstick.py` stopgap alone nudged 65 tickets 460 times in 9 days for just one of them.
- **Next: an idle fleet that looks healthy, and a landing path that cannot keep main green.** Dispatch stalls, dependency droughts and gates showed up as "ticket supply" or "capacity". Merges serialised behind one lock, and main was red more than half of one measured week.
- **Most fixes became host glue, not aiur features.** Each pass fixed the hour's symptom in a script, a rule or a memory note. That added up to 1,078 off-main scripts and two rule files that grew every day. Upstream aiur fixes did land (about 40 issue and PR numbers in the logs) and many held, but new traps of the same shape kept appearing.
- **Kevin stopped the hourly pass on 2026-12-05 ("no more meta improves").** By then most passes restated standing items, and the audit timed out under the load it measured. The recommendation at the end keeps the ledger and the "fix the cause" rule, and drops the hourly cadence and the habit of writing a rule for every lesson.

## How to read the evidence

- Paths are repo paths under `docs/meta/`. `2026-11-14/0610.md` is the pass written at 06:10Z on 11-14. Files named `ops-cNN.md`, `core-ops-cNN.md` or `games-ops-cNN.md` are rolling ops-lane logs, one per lane cycle, from 12-03 on.
- **Local-only logs.** These are cited but are not yet on the research branch (untracked on the executor host): `2026-12-04/games-ops-c23.md`, `2026-12-04/games-ops-c24.md`, `2026-12-06/ops-c36.md`, `2026-12-06/ops-c37.md` and `2026-12-07/ops-c40.md`. These have local edits newer than the committed copy: `2026-12-04/core-ops-c23.md`, `2026-12-04/ops-c25.md`, `2026-12-05/ops-c34.md` and `2026-12-06/ops-c35.md`.
- **Gaps.** No logs exist for Nov 3–7 or Nov 10; the pass listener was dead (see class 9). Logs from 10-30 and most of 10-31 cover creative work, not the fleet.
- Ticket numbers: "core" is its-everdred/open-game-maker, "og" is its-everdred/open-games, "aiur #n" is aiur-team/aiur.
- Hours and counts are as the logs state them. They are lower bounds: a pass logs what it noticed.

## Problem classes, ranked by cost

Ranking weighs hours of fleet or ticket time lost, tickets affected, and how many times the class came back after a fix.

| Rank | Class | Rough cost in the logs | Recurred after fixes? | aiur owner |
|---|---|---|---|---|
| 1 | Tickets stuck in operator-only states | Hundreds of ticket-hours; 65 tickets nudged 460 times in 9 days for one state; single tickets idle 6.5–115 h | Yes, every week, in new shapes | C3, C7 |
| 2 | Dispatch stalls and idle fleets that look healthy | 9.5 h fleet-wide on 12-15; 3.5 h core on 12-04; 6 h DesignGate; poll stalls up to 5 a day | Yes | C2, C3, C4 |
| 3 | Merge, CI and landing bottlenecks | Main red 54.5 % of a week; merge lock held 15.5 h of 24; a core bump cost 2.5–4 h | Yes | C6 |
| 4 | Daemon restarts and host overload | Self-inflicted outages of 18–30 min, several a day on 12-03; 4 h with no merges after an OOM; a frozen host that took down a game server | Yes | C4, C5 |
| 5 | Stale state and silent misses | API down 5 h; voice and New Game broken on prod for 12 days; one game failed to publish 48 times over 4 days | Yes | C2, C8, alerting |
| 6 | Review-loop latency and unrelayed picks | Loop median 59–311 min against a ≤15 min target; 12 picks unrelayed 4 h; 19 finished rounds with no card | Partly fixed | C7 |
| 7 | Worker setup failures | gm-core loaded on 33 of 269 tickets; Claude starts failing 23 of 65; 20-min hangs; the 12-15 outage | Yes, per backend | C1, C9 |
| 8 | Usage and budget meters | Codex at 97 % unnoticed; stale meter after every reset; GitHub budget holds sending tickets to error | Yes | C10 |
| 9 | The meta pass itself | A 6-day and a 20-hour gap; rules files grew daily; many passes logged without fixing | Stopped 12-05 | n/a |
| 10 | The Executor's own tooling and errors | Pass-sized outages from its own waiters, locks, restarts and edits | Yes | C8, C4 |
| 11 | Release and pin management for the host's own aiur | Pins 78 commits off main for 17 days; crash-loop rollback | Fixed by policy | C5 |
| 12 | Host-side test fidelity | Days of false game failures from software WebKit under load | Fixed late | (OGM, not aiur) |

### 1. Tickets stuck in states only an operator could leave

**Symptoms.** A ticket stops moving with no worker, while status shows nothing wrong. These traps came back across the whole range:
- **ci-wait takes no turn.** Review asks, rework notes and verdicts sit unread on green PRs. Four PRs sat idle 40 min, then four more the next hour (`2026-11-01/1900.md`, `2000.md`). #321, #322, #367 and #392 sat idle for hours after reworks (`2026-11-14/0910.md`). "A dozen" verdicts sat on ci-wait drafts (`2026-11-13/2210.md`).
- **A merged PR leaves an open ticket in human-review or ci-wait.** #541 sat 6.5 h (`2026-11-16/0810.md`). Twelve tickets were stuck after merge (`2026-11-27/1300.md`). Twelve idled 1–115 h with skip reason `unauthorized` (`2026-12-01/1615.md`). core#1782 sat 47 min after its PR merged, and `--todo` was refused with "queued 0" (`2026-12-04/ops-c29.md`). This is `unstick.py` rule 3: 460 actions on 65 tickets (`nuc-findings/incidents.md`).
- **`agent:error` with no exit.** The stall guard errored 13 tickets in a morning (`2026-11-11/0410.md`–`0910.md`). An invite fixture that expired at midnight failed every PR, and six tickets stayed errored for up to 34 h after the fix was on main (`2026-12-01/0615.md`). Budget holds were counted as retries (`2026-11-27/0200.md`, `2026-12-02/0115.md`). "No code change needed" ended in error, not closed; core#1636 sat 16 h (`2026-12-04/ops-c25.md`). The no-change cap falsely errored workers that were only waiting (`2026-12-05/ops-c34.md`, `2026-12-06/ops-c35.md`).
- **Claims.** `claim_released` / "tracker retry exhausted" after a GitHub 504 (`2026-11-12/0810.md`, `2210.md`; `2026-11-17/1310.md`, `2310.md`). Two-way voice (core #879) sat 10 h, invisible (`2026-11-18/1510.md`). Runner-less and orphaned claims after restarts (`2026-11-13/0010.md`–`0710.md`; `2026-11-27/0600.md`; `2026-12-02/1615.md`). An orphan release left `agent:in-progress`, and og#1405 sat idle 307 min (`2026-12-05/0115.md`).
- **Latches and pauses.** `max_agent_duration` pauses that nothing resumed (`2026-11-12/1010.md`, `1410.md`); it was finally disabled (`2026-11-27/0800.md`). The 80-dispatch lifetime latch fired at least 12 times on 10 tickets from claim churn (`2026-12-05/ops-c31.md`–`ops-c34.md`). Pausing a queued ticket wrote a permanent queue hold (aiur #8712, `2026-12-04/ops-c26.md`, `ops-c27.md`).
- **Loops that held a slot.** Draft PRs could not enter human-review, so workers looped no-change turns 9–12 times an hour (`2026-11-11/1210.md`, `1310.md`, `1910.md`). Stale-thread no-op loops (`2026-11-27/1000.md`–`1200.md`). Merged-and-waiting loops, with core#1956 dispatched 17 times (`2026-12-05/ops-c32.md`, `ops-c33.md`).

**Root causes found.**
- Each wait state has an entry but no automatic exit. aiur moves a ticket into ci-wait, human-review or error and relies on an outside event to move it out; when the event never comes, nothing does.
- Some were ours: our own `.aiur/config` listed human-review in `tracker.active_states`, which caused one no-op loop family (`2026-11-14/0610.md`).
- Label writes race with polls (`--todo` answering "queued 0": `2026-11-15/0910.md`, `2026-12-04/ops-c29.md`; 17 times in `unstick.py`'s log).
- GitHub timelines over aiur's 512 KB read cap (`2026-11-11/1210.md`, aiur #7973).

**What was tried.**
- Hand relabels, then written recipes in `CLAUDE.md` (at least eight of its dated rules are recovery recipes for one state each).
- Scripts: `decide.sh`, `file-ticket.sh` and a standing sweeper agent (`2026-11-20/0635.md`). Then `unstick.py` on a 10-minute timer (`2026-12-01/1715.md`).
- Upstream fixes for many single traps: aiur #7973 (timeline cap), #7989 (runner-less claim), #7995 (declared blockers advisory), #8000/#8027 (ci-wait after red CI), A1 wake-on-input, #8017 (merged PR closes the ticket), #8045 (keep the claim through a GitHub outage), #8398/#8405 (phantom decision hold), #8651, #8719, #8723.
- Epic aiur #8426, "every state needs an automatic exit" (`2026-12-01/1715.md`), and aiur #8394, a recovery ledger.

**Did it hold?** The single fixes held for their exact trap. The class did not. A merged PR left in a wait state was "fixed" at least three times (aiur #6248, #8102, #8017; #8114 filed `2026-11-24/2040.md`) and was still the top `unstick.py` rule in December. `unstick.py` itself created stuck states (it stripped human-review, then `--todo` failed: `2026-12-04/games-ops-c24.md`).

**aiur component.** C3 (automatic recovery from operator-only states): every state gets a documented automatic exit with a bounded wait, or an explicit "needs human" reason in status. C7 (decision delivery that reaches a worker in any state) removes the ci-wait and human-review part.

### 2. Dispatch stalls and idle fleets that look healthy

**Symptoms.**
- **The fleet sits at 0/N while status gives a plausible reason.**
  - On 12-15 every Codex start failed for 9.5 h, and status said "ticket supply" (`aiur-experience-brief.md`, problem 1).
  - "Why no new work?" after three hours of idle reports (`2026-11-09/0600.md`). Core #780 sat 5 h with the core fleet idle (`2026-11-14/1010.md`).
  - Core dispatched nothing 09:29–13:00Z with free slots (`2026-12-04/1315.md`).
- **Dispatch-loop stalls.**
  - "poll stale" stalls of 20–40 min, three to five a day (`2026-11-19/2010.md`, `2026-11-20/0410.md`). The root cause was file-server contention and an oversized usage-ledger checkpoint (`2026-11-20/0535.md`).
  - `:ci_poll` and `:optimistic_attention` stalls (`2026-12-03/0315.md`, `2026-12-04/ops-c29.md`; aiur #8656/#8662, never proven fixed).
  - The orchestrator flapped "unresponsive" every 2–3 min (`2026-12-05/ops-c30.md`).
- **Gates misread as capacity.**
  - The AIMD envelope held the fleet below its cap (`2026-11-01/1600.md`–`2200.md`). Once it held at cap 1 on a stale PSI sample (`2026-12-03/games-ops-c20.md`).
  - DesignGate (`design_required`) held four P1 tickets 6 h, and two passes called it capacity (`2026-12-01/1415.md`). It recurred at 603 min (`2026-12-02/2215.md`).
  - A dependency drought was blamed on the usage floor (`2026-12-03/0715.md`, `0815.md`).
- **Supply.**
  - Tickets filed without `agent:todo` never ran (`2026-11-14/2310.md`, `2026-11-27/0700.md`, `2026-12-02/0015.md`).
  - One errored ticket blocked 11 others (`2026-11-30/0415.md`).
- **Priority ignored.** Priority 0 ranked last (aiur #8279, `2026-11-29/0230.md`). Fresh tickets took slots ahead of priority-1 rework (`2026-11-24/1210.md`, `2026-11-25/1640.md`).
- **GitHub budget broker.**
  - Actor-budget admissions over their cap (`2026-11-17/0210.md`, `2026-11-20/1250.md`).
  - `:unauthorized` declines from the core broker share (aiur #8456/#8458, `2026-12-02/0115.md`).
  - SQLite index corruption stalled the fleet (aiur #8134, `2026-11-26/1100.md`).

**Root causes found.** File-server contention and checkpoint size (fixed in the stall-6 build). A CaseClauseError in candidate fetch (stall-10). Budget-broker accounting (#8458). In the games daemon, BEAM CPU starvation inside its own cgroup (aiur #8713, `2026-12-04/ops-c28.md`). The 12-15 skills symlink. The constant across all of them: status names a binding reason that is not the real one, and no alert says "the same failure on N tickets".

**What was tried.** `set max-agents <same cap>` to reset the envelope (a rule). `og-dispatch-watchdog.sh`, which restarted daemons and caused outages (class 4). A renice loop for #8713 that silently stopped after a cgroup move (`2026-12-05/0015.md`). The idle-fleet rule in `CLAUDE.md`. The ledger's skip reasons, which finally surfaced `unauthorized` and `design_required` by name (`2026-12-01/1615.md`).

**Did it hold?** The upstream stall fixes held for their causes. The watchdog and renice stopgaps did not. The misread-reason pattern recurred to the last day.

**aiur component.** C2 (backend circuit breaker, fallback and one fleet-level alert). C4 (self-supervising daemon: admission by per-worker load, self-heal on dispatch stall). A status line that always names the true binding reason for each held ticket; the Ticket Core in `aiur-replaceable-core.md` proposes exactly that ("a reason for every held ticket").

### 3. Merge, CI and landing bottlenecks

**Symptoms.**
- **Serial merges.** 45–55 min each, 75+ min with asset rebuilds (`2026-11-22/0530.md`, `2026-11-23/0545.md`).
- **The merge lock.** Held 1 h 45 min by retrying publishes (`2026-11-29/0715.md`), 3 h by one core bump (`2026-11-29/2315.md`), and 15.5 h of 24 on 12-05 (`2026-12-05/initiative-lane.md`).
- **Core bumps** cost about 4 h with serial publishes (`2026-12-03/1715.md`); 409 min from request to publish for one game (`2026-12-06/ops-c35.md`).
- **Main red.**
  - About 4 h on 12-04, found only through a stuck PR (`2026-12-04/2215.md`).
  - 5 h on 12-05 (`2026-12-05/0615.md`).
  - 54.5 % of one week (`ogm-merge-bottleneck-report.md`).
- **Executor merges turning main red.** A rules file over its line cap, twice (`2026-11-29/2015.md`, `2026-12-02/0715.md`). A merge over a known-red test (`2026-11-29/1715.md`).
- **Green with nothing run.** Local CI passed a core bump in 17 s with no packages selected, twice (`2026-11-09/1500.md`, `2026-11-13/0410.md`). Automerge bypassed the per-game gate for 55 PRs (`2026-12-04/games-ops-c22.md`).
- **CI churn.** The `edited` trigger cancelled runs 3–5 times per sha (`2026-12-01/2015.md`). A gate fix never re-ran PRs already red (`2026-12-06/ops-c37.md`). Gates switched on without baselines gave days of false reds (`2026-12-05/ops-c33.md`, `ops-c34.md`).

**Root causes found.**
- One serial lock covered merge, CI and publish, and publishing held it.
- No merge queue on a user-owned repo (`2026-11-02/0803.md`).
- CI concurrency cancelled pending main runs, so main health had no verdict (brief v2, problem 3).
- Several landers ran at once on one GitHub budget.

**What was tried.**
- `og-merge.sh`, then `og-batch.sh` (batch and bisect; first useful batches `2026-11-23/1445.md`, `1645.md`).
- Per-game CI (`2026-11-20/2000.md`).
- The lock released before publish. Parallel publish two at a time: 31 min for 5 games (`2026-12-04/ops-c29.md`).
- Request-only bumps: unrequested bumps fell from 136 to 0, and bump publish success rose from 59 % to 94–96 % (`2026-12-04/shared-core-metrics.md`, `2026-12-05/1415.md`).
- A MAIN-RED health check (`2026-12-04/2315.md`).

**Did it hold?** og-batch, per-game CI, request-only bumps and parallel publish held. Merge latency still rose to a 181 min median on 12-05. Main stayed red often, and aiur's own merge features did not form a batch-and-bisect train (`aiur-merge-inventory-pc.md`).

**aiur component.** C6 (one landing path: a lander per repo with pluggable local CI, batch and bisect, main health that treats cancelled and superseded runs as no verdict, fixers that check for an existing fix, and a drain mode). Detail in `ogm-merge-bottleneck-report.md` and `docs/research/2026-12-14-merge-throughput.md`.

### 4. Daemon restarts and host overload

**Symptoms.**
- **Load spikes** of 80–260 on a 12-core host from worker test runs, Chromium, Blender and WebKit. Each one cut the agent cap and made RPCs time out:
  - `2026-11-14/0210.md`: vitest with about 113 workers per worker.
  - `2026-11-23/0240.md`: load 150–260.
  - `2026-11-27/1800.md`, `2026-11-28/0400.md`.
- **Restarts that lost work.**
  - A restart to refresh a meter killed local CI (exit 143) and orphaned tickets (`2026-11-09/1300.md`).
  - `--keep-agents` still lost sessions (`2026-11-11/1010.md`); it lost all 5 games workers (`2026-12-05/ops-c32.md`). aiur-main fell back to a plain restart after a 10 s RPC timeout and killed every games worker (`2026-12-05/ops-c33.md`, aiur #8736).
  - A restart without `--keep-agents` killed everything under the workspace root, including local CI (`2026-12-03/games-ops-c19.md`).
- **Self-inflicted outages.**
  - The dispatch watchdog SIGTERMed a daemon mid-restart (`2026-11-20/0535.md`).
  - Three restart starters collided (`2026-12-03/2315.md`). Games outages of 18–20 min followed restarts of stalls that would have cleared by themselves: "an automated cure worse than the disease" (`2026-12-04/0115.md`).
- **Memory.**
  - aiur analytics reducers used about 2.5 GB each; the session's reaper killed the Executor loops; nothing merged or deployed for 4 h (`2026-11-23/0240.md`).
  - A WebKit check grew to 21 GB in 7 min (`2026-11-30/1915.md`).
  - Core dumps of 9–15 GB landed in workspaces (aiur #8729).
  - On 12-06 a game server on the host paused its players at load 80 with 15–19 GB in swap. Caps went to 1, and Kevin paused everything (`2026-12-07/ops-c40.md`).
- **Upgrade crash loop.** 31 crashes on core and 7 on games on one aiur build; rolled back (`2026-12-01/aiur-fix-verification.md`).

**Root causes found.**
- Admission counts workers, not their load: one worker's subprocesses used 5 cores.
- A restart can launch the daemon outside its slice.
- The keep-agents handoff fails under exactly the load that prompts a restart.
- The BEAM competes with its own workers inside one cgroup (aiur #8713).

**What was tried.**
- Slices with memory and CPU caps, then systemd user units for the Executor loops. These held: no more reaping.
- A 4 GB scope for QA browsers (held).
- A per-instance restart lock and `aiur-restart.sh` (held).
- Cost-aware watchdog thresholds (held).
- The renice stopgap (did not hold).
- Fixes for #8657/#8660 (keep-agents preflight).

**aiur component.** C4 (self-supervising daemon: single starter, guaranteed cgroup, load-based admission, clean self-restart with agents kept, a CLI that answers under load). C5 for upgrades.

### 5. Stale state and silent misses

**Symptoms.** Something was broken for hours or days, and the only record was a log line nobody read.
- **The app API was down 5 h.** "DOWN after restart" appeared ten times in a log, but the audit checked pids, not ports (`2026-11-09/1500.md`).
- **Voice and New Game.** Two-way voice merged Nov 6 and never deployed. New Game returned errors on prod from Nov 6 to Nov 18 (`2026-11-18/1610.md`).
- **Fixes that never applied.** The auto-update loop ran 3-day-old code because edits were moved in under a running copy (`2026-11-14/0510.md`).
- **Notifications and indexes.** 10,131 `executor_notify_error` lines, and no notification was ever delivered (`2026-11-24/1940.md`). The map index sat empty for weeks (`2026-11-24/2240.md`).
- **Publishing.** One game's publish failed 35, then 47, then 48 times over 4 days with no ticket. The only record was a silent `auto_publish_failed` (`2026-11-29/0315.md`, `2026-12-02/0415.md`, `1615.md`).
- **Checks.** The post-deploy play check failed on every run with no attention line (`2026-12-03/1815.md`). The game-health matrix was red from its first run and told no one (`2026-12-04/games-ops-c23.md`). The ticket ledger timed out and read as "nothing STUCK" (`2026-12-05/ops-c30.md`).
- **Merged is not shipped.** Kevin found the broken game first "3rd time in 2 days" (`2026-11-24/0300.md`).

**Root causes found.** Liveness checks instead of outcome checks: pid instead of port, file changed instead of code loaded, CI green with nothing selected, published instead of playable. Failures were recorded per event, with no owner and no escalation on repeats.

**What was tried.** `stack-health.sh`, `prune-stale-dist.sh`, `prod-freshness.py`, `host-pipeline-health.sh` with HS_ATTENTION lines, a P0 rule for a check failing on two or more builds, and the post-deploy QA hook. Several held. They also produced alarm fatigue: PERSISTING lines re-fired every hour, and handled lines were not recorded (`2026-12-03/0715.md`, `0915.md`, `1415.md`; `2026-12-04/0015.md`).

**aiur component.** An alert model with an owner, a "same signature N times" rollup and handled state (part of C2; `aiur-fleet-autopilot.md` proposes one Executor inbox with handled state). C8 (a general wait primitive) for waiters that watch the wrong marker. Most of this class is in OGM's own deploy chain, not aiur.

### 6. Review-loop latency and creator picks not relayed

**Symptoms.**
- **The loop never met its target.** Kevin named the review loop the core metric on 11-20 (verdict → worker gets it → next round rendered → round visible). Its median was 59 min at baseline (`2026-11-20/0740.md`), then mostly 70–263 min. It peaked at 311 min, with 0 loops closed in 24 h (`2026-12-05/1615.md`–`2015.md`). It never met the ≤15 min target, and n was often 1–5.
- **Picks not relayed.** Twelve page answers sat unrelayed about 4 h because the wake reminder named a retired page (`2026-11-18/1910.md`). Hero verdicts sat 13 h (`2026-11-22/1300.md`). #803's Command sat 23 h unshown (`2026-11-16/0310.md`).
- **Finished rounds never shown.** 19 finished rounds had no card, and Kevin asked "anything to review?" 19 times (`2026-11-26-request-audit/report.md`). Six uncarded tickets were found on 12-05 (`2026-12-05/1815.md`).
- **Command delivery.** Non-blocking Commands expired unseen (`2026-11-08/1900.md`, aiur #7872/#7901). Executor answers stuck in `dispatch_pending` (`2026-11-09/2300.md`). Rework reasons never reached workers with `dispatch_failed :cause_unknown` (aiur #7999, `2026-11-30/0615.md`).
- **The relay agent itself.** It ended silently after 7 h and 9 h (`2026-11-20/1045.md`, `2026-11-21/1350.md`), hit its turn cap (`2026-12-02/1215.md`), and lost page access after a login switch (`2026-11-24/1640.md`, `2026-11-30/0115.md`).

**Root causes found.** Decisions go to a running worker; a worker in human-review or ci-wait takes no turn (`2026-11-19/2110.md`: 16 decisions unread). The review page was outside aiur and depended on one Claude login and one always-on agent.

**What was tried.** Non-blocking picks with media (held: the fleet no longer idled on picks). `decide.sh` (comment + rework + message). A 60 s relay agent. One page per login. Card checks (EXECUTOR-QUESTION, KEVIN-QUESTION). `uncarded_reviews()`.

**Did it hold?** Relay latency fell to about a minute while the relay ran. The loop stayed slow because the slowest stage moved to worker time and Kevin's own wait. That is not an aiur defect.

**aiur component.** C7 (one command that delivers a decision to a ticket in any state and confirms delivery). The in-app review in OGM (core #843) replaces the page and the relay.

### 7. Worker setup failures: skills, workspaces, sandbox, backends

**Symptoms.**
- **Skills.** gm-core was loaded on 33 of 269 tickets (`2026-11-08/1154.md`). Skills were not injected for Claude workers (`2026-11-17/1510.md`). aiur reads `.claude/skills` while these lived in `skills/` (`2026-11-22/0530.md`). The preload size cap silently paused tickets for 15 h (`nuc-findings/incidents.md`; `2026-12-06/ops-c36.md`).
- **Sandbox.** 42 read-only-filesystem errors in one ticket (`2026-11-11/0010.md`). 83 Codex turns failed on an invalid writable root (`2026-12-02/1115.md`). Workers cannot run user systemd (`2026-12-04/ops-c27.md`).
- **Workspaces.** Re-dispatched workspaces came back without `node_modules`, and workers couldn't install. A checkout was deleted mid-run (`2026-11-18/1810.md`). 1,766 tracked deletions (`2026-12-03/core-ops-c21.md`).
- **Model and effort.** These were per thread, so `redispatch`, `pause` and `resume` kept the old model (`2026-11-09/2000.md`, `2100.md`). Fixed by aiur #8025 (held).
- **Headless Claude.** A plugin Stop hook held turns open 20 min. An npm self-update removed the binary, and 1 start in 10 failed (`2026-11-22/0800.md`, `1100.md`). EPIPE at start failed 23 of 65 sessions, and a host timer downgraded the fix an hour later (`2026-12-05/ops-c34.md`).
- **Codex start hang.** Codex hung at `thread/start` because its skills directory contained `node_modules` (12-15, `aiur-experience-brief.md`).

**Root causes found.** Each backend's start path depends on host state that aiur neither owns nor checks: the skills tree, the binary version, user plugins, writable roots, installed dependencies.

**What was tried.** Role-label skill mapping. `fresh-thread.sh`. The `claude-headless` shims (in `exhibits/`). `prepare-workspace.sh`. `writableRoots` edits per ticket. A skills mirror without `node_modules`. Most held. Each one is a host script aiur's own backends now depend on.

**aiur component.** C1 (the standalone runner owns workspace prep, skills, isolation and binary pinning behind one contract). C9 (a host-step broker for what sandboxed workers can't do). The runner-up "workspace and skills hygiene" in brief v2.

### 8. Usage and budget meters

**Symptoms.**
- **The Codex meter.** It stayed stale after every weekly reset until a daemon restart, and the restart killed runs (`2026-11-09/1300.md`). It was at 97 % with no check reading it (`2026-11-22/0000.md`). At 96 % with the paid fallback spent, both fleets went idle and it surfaced only as `claim_released` (`2026-11-17/1410.md`). The fleet was starved from 11-24 16:40 to 11-25 16:28.
- **Claude logins.** The Executor's 5-hour limit stopped the whole loop for 2 h (`2026-11-01/0205.md`). The meter showed only the worse of two logins, and capacity was misreported to Kevin (`2026-11-30/0315.md`, `2026-12-01/0215.md`).
- **Paid credit.** The image broker silently spent paid credit (62 × 402 responses, `2026-11-20/0410.md`).
- **GitHub budget.** Holds were counted as retries and sent tickets to error (class 1). Local `shared_budget` holds applied while the real budget remained (`2026-12-05/ops-c30.md`). The 5,000/h REST limit was shared by daemons, workers and scripts (brief v2, problem 9).

**What was tried.** A usage line in every audit (held as a habit). A restart recipe after resets. A usage gate in `codex-launch.sh` that refuses at 98 % (held). aiur fixes to budget accounting (#8456/#8458).

**aiur component.** C10 (an account-wide meter with a stated stale-meter policy, resets picked up without a restart, starts gated on the same meter). `aiur-github-budget.md` and `aiur-quota-waste-analysis.md` cover the GitHub and quota sides.

### 9. Process issues with the meta pass itself

**Symptoms.**
- **Liveness.** The listener died at compactions: about 4 h (`2026-11-01/1100.md`), 6 days, "rule existed; I didn't follow it" (`2026-11-08/1154.md`), and 20 h (`2026-11-29/0230.md`). It was moved to a systemd timer on 11-29; that held. The timer then typed into Kevin's open dialog and answered it for him (`2026-12-04/0415.md`).
- **Logging instead of fixing.** Recoveries were run by hand for days with no owner ticket. Kevin caught it, which led to the "cause, not instance" rule (`2026-11-13/0710.md`). The same miss was logged again later (`2026-11-30/1215.md`, `2315.md`; `2026-12-02/0415.md`). "To watch" items carried for days. Twenty-four "lean" passes during the capacity outage repeated the same numbers (`2026-11-24/2140.md` on).
- **Rules ballooned.**
  - Nearly every pass added a line to `CLAUDE.md` or the gm skill: about 20 in two days on 12-03/04.
  - Some rules encoded wrong diagnoses and were retracted (`2026-11-13/0910.md`, `2026-11-14/1010.md`). Some over-corrected and caused rework (`2026-11-11/0110.md`, `1110.md`).
  - By 11-26, `CLAUDE.md` was 36.7 KB, memory had 124 entries, and there had been 52 compactions in two weeks (request audit).
- **Scripts grew against direction.** Kevin said "no writing one off scripts" (`2026-11-29/0715.md`) and "should exist in aiur, not one off" (`2026-12-01/0715.md`). The 818 unversioned Executor files of 11-26 became 1,078 workaround scripts by 12-15 (`executor-scripts-themes.md`).
- **Cost and noise.** Logs grew to 21–40 KB per lane cycle. Per-minute status chatter was "inefficient and distracting" (`2026-11-20/0410.md`). The audit took 6 min 50 s and timed out under load (`2026-12-05/0315.md`, `1415.md`, `1615.md`). Several of the last passes say "Changes made: None" (`2026-12-05/0115.md`, `0215.md`, `0315.md`, `1715.md`, `1915.md`).
- **Stopped.** Kevin stopped the pass at about 20:20Z on 12-05 with "no more meta improves". No log records the reason; the agent's memory note guesses cost and noise. Rolling ops lanes, the relay lanes, the health-audit timer and `ticket-ledger.py` carried on until Kevin paused all work on 12-06 (`2026-12-07/ops-c40.md`).

### 10. Other recurring classes

- **The Executor's own tooling caused outages.**
  - Waiters matched their own command line (`pgrep -f`) and waited for hours: `2026-10-31/1249.md`, `2026-11-13/1110.md`, `2026-11-20/0410.md`, `2026-12-02/1815.md`.
  - A child inherited a lock descriptor, deadlocking merges for about 50 min (`2026-11-14/0710.md`).
  - Editing a script while it ran broke merge run 329 (`2026-11-13/1210.md`).
  - Replacing scripts with `mv` dropped their exec bit (`2026-12-03/1215.md`).
  - Scripted edits with mid-line `//` comments swallowed arguments (`2026-10-31/1040.md`, `2026-11-14/0110.md`).
  - A heap snapshot took the prod API down for 7 min (`2026-12-05/ops-c33.md`).

  Each became a `CLAUDE.md` rule. The `pgrep` rule was broken three more times before `executor/procs.sh` replaced it. Lesson: a rule for an agent's attention fails; a tool works. In aiur terms this is C8 (a wait primitive), and C4 for restarts.
- **Release and pin management for the host's own aiur.** Off-main pins drifted 78 commits from main for 17 days. Swaps left daemons down or missing their CLI (`2026-11-13/0310.md`, `2026-11-26/1600.md`). Rebuilds took about 95 min. Kevin ruled on 11-27: only aiur main, upgraded through the normal flow. C5.
- **Cross-session dependency on the second machine's aiur session.** Briefs sat unsent in a tmux input box for 14 h (`2026-11-11/1910.md`). Replies took 3+ hours (`2026-12-04/1115.md`, `shared-core-metrics.md`). Listeners auto-muted (`2026-12-05/0415.md`). Tooling fixed delivery checks (`tell-aiur.sh`); the class persisted.
- **Host test fidelity.** Software WebKit at DPR 3 under load failed games that worked, for days. The proof came when the last passing build failed identically (`2026-12-05/ops-c33.md`). This is OGM's own QA, not aiur, but it cost review rounds and merges.
- **Security slips.** Secrets printed by agents (`2026-11-18/1710.md`, `2026-12-02/0815.md`). A public tunnel on a dashboard (`2026-12-01/1515.md`). `aiur-worker-sandboxing.md` covers the aiur side.

## What the meta-improve process got right

- **It measured.** The review-loop metric, prod freshness, the ticket ledger, shared-core metrics and the fix-verification pass turned arguments into numbers. Several "fixed" claims were caught as FAIL or "not proven" (`2026-12-01/aiur-fix-verification.md`; #8662 in `2026-12-04/ops-c29.md`).
- **It pushed causes upstream, and many fixes held.** About 40 aiur issues and PRs trace to these passes. Fixes often came back within hours once delivery to the aiur session was confirmed: probe kills, timeline cap, runner-less claims, ci-wait after red, per-turn effort, stall-6 and stall-10, restart preflight, core-dump limits.
- **It replaced attention rules with tools when rules failed.** `procs.sh` for self-matching waiters, `decide.sh` for decision delivery, `file-ticket.sh` for the queue race, `retry.sh` for RPC timeouts, `host-steps.sh` for host asks, systemd units for loops the session could lose. These held where the matching `CLAUDE.md` rules had not.
- **"Fix the cause, not the instance" and "account for every open ticket"** were the right rules. The ledger found 31 idle tickets that hourly alert-reading had missed (`meta-improve` skill, 12-01).
- **It placed work by layer** (`docs/layers.md`, `2026-11-11` layer audit). That is why this research can say which fixes belong in aiur.

## What it got wrong

- **Hourly was the wrong cadence.** Most defects lived for days and needed a code change in another repo. An hourly pass mostly re-logged them. Lean passes, "Changes made: None" and audits timing out under load are the signs.
- **A lesson became a rule by default.** The skill says to persist every lesson where agents will act on it. In practice that meant a new dated line in `CLAUDE.md` or the gm skill almost every hour. Few lines were retired when the aiur fix landed. Some encoded wrong diagnoses. The rule files became the largest context cost in every session and were themselves a source of compaction churn.
- **Fixes went into host glue against the owner's direction.** A pass had an hour to show a fix, and a host script is the fastest fix. The result is 1,078 off-main scripts, 84 % one-off, which the next agent cannot find or trust, and whose stopgaps (renice, watchdog, unstick) sometimes caused the next outage.
- **It audited the operator's actions, not the system's state,** until 11-27 (`2026-11-27/2100.md`). It trusted alerts until the ledger came in on 12-01. Kevin repeatedly found the broken thing first.
- **It ran inside the session it was auditing.** It shared the Executor's context, tokens and failure modes (compactions, login switches, load). When the host was in trouble the audit was too.
- **Its output was not for Kevin.** Hour logs of 20–40 KB with no decision for him. When he stopped the pass, he lost nothing he used.

## Recommendation: how a future self-improvement loop should work

1. **Event-driven, not hourly.** Run a retro when a trigger fires: the same failure signature on N tickets, a ticket stuck past its state limit, a recovery applied twice, Kevin's pushback. Add one short daily rollup. Nothing runs in a quiet hour.
2. **Out of the operator session.** Run it as a ticketless runner job (the `codex-agent.sh` / C1 contract) on a cheap model, reading the ledger, alerts and logs. It writes one record per defect, not one log per hour.
3. **A defect ledger, not a rules file.** Each recurring problem gets one row: signature, first and last seen, count, cost, owner layer (aiur, OGM core, game), owner ticket, and status. Recurrence updates the row. A row without an owner ticket within a day is the only thing that escalates.
4. **Rules only as a last resort, and with an expiry.** A workaround rule must name the owner ticket that removes it. Close the ticket and the rule goes with it. Prefer a tool or a check to a rule. Cap the rules file and make a pass delete before it adds.
5. **Fix in the owning repo.** Fleet behaviour goes to aiur through ticket → branch → PR → merge → upgrade. A host script is allowed only as a stopgap tied to that ticket, and it is deleted when the fix ships. The 10 candidates in `aiur-research-brief-v2.md` are the list to burn down.
6. **Measure outcomes, not activity.** Track a few numbers: idle slot-hours with ready work, ticket-hours in operator-only states, main-red hours, merge latency, review-loop time, and recoveries per day. Trend them daily. A self-improvement loop is working when recoveries per day fall to zero, not when it writes more.
7. **Kevin sees one thing.** A short weekly note: what got cheaper, what is still costing hours, and any decision only he can make. Nothing else reaches him.

## Related

- `aiur-research-brief-v2.md`: the 10 feature candidates (C1–C10) and directive 1, the standalone runner.
- `executor-scripts-themes.md`: the 1,078 scripts by theme.
- `nuc-findings/operational-lessons.md`, `incidents.md`, `alerts.md`: counted evidence, 12-01 to 12-15.
- `aiur-replaceable-core.md` and `aiur-factory-components-review.md`: the architecture the fixes should land in.
- `aiur-fleet-autopilot.md`: moving host glue into one aiur `fleet:` block.
- `docs/research/2026-11-29-ops-root-causes/` and `docs/meta/2026-11-26-request-audit/report.md`: earlier root-cause work and the request audit.
