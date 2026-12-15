# aiur incidents recorded on the NUC

Source: `~/.local/state/ogm/aiur-incidents.jsonl` (29 records, 2026-12-08 to 2026-12-15, all by the NUC Executor, written with `aiur-incident`).
Second source: `~/.local/state/ogm/unstick.log` (the stopgap recovery timer, 1,556 lines, 2026-12-01 to 2026-12-15).

Ticket numbers: "core" is its-everdred/open-game-maker, "og" is its-everdred/open-games.
No record had an `aiur_issue` filled in. None of these were linked to an aiur issue when recorded.

## By kind

24 kinds. Sorted by count, then by how much they block work.

| Kind | n | First / last seen (UTC) | What happened (example) | Workaround used |
|---|---|---|---|---|
| before-run-pause-no-retry | 3 | 12-08 22:08 / 12-09 06:03 | og #1520 and #1521 paused with `before_run_failure` and sat 15 h, then 7 h more. Real cause: their mandatory skills were 108,034 B and 131,049 B, over `agent.skills.preload_max_bytes` 106,496. A failure that cannot pass on retry was retried, then paused, with no Command and no visible label on GitHub. | Raised the cap to 160 KB; shipped #1521 by hand (og PR #1589). |
| daemon-memory-bloat | 2 | 12-12 09:09 / 09:24 | Games daemon BEAM grew to 7.4 GB RSS in 14 h. Its slice passed MemoryHigh (10.58 G of 9 G), which throttled every Codex worker in the slice: no Codex calls 08:10 to 09:10Z. The daemon then refused a restart (`handoff_preflight_rpc_failed`) and ignored SIGTERM for 90 s. | SIGKILL of the BEAM. Slice fell from 13.07 G to 5.07 G. 7 driver worker units were unaffected. |
| queue-write-outcome-unknown | 2 | 12-08 22:08 / 12-09 02:17 | `queue add` / `remove` / `set` / `order` answer "outcome unknown" at load ~100 (RPC timeout 180 s). `queue show` lists entries as state unknown. One remove answered "outcome unknown" but had applied. | Re-run and read back with `queue show`; `priority:1` + `agent:todo` instead. |
| agent_response_timeout | 1 | 12-14 13:22 | og #1501: 3 attempts ended `:response_timeout`, retry exhausted, `agent:error`. Same signature as the fleet-wide 12-15 outage, 11 h earlier. | Drop `agent:error`, `--todo`. |
| codex-response-timeout | 1 | 12-15 10:09 | Every NUC Codex worker failed ~47 s after `backend=codex` (session_id n/a). Covered by the brief (candidate 2). Extra fact: `restart --keep-agents` at 09:57Z did not fix it. | Moved the work to Codex Cloud; later fixed the skills dir. |
| codex-usage-not-polled | 1 | 12-08 22:08 | Both Codex accounts showed `usage_not_polled` while Codex was first in routing. | None. |
| duplicate-account-row | 1 | 12-08 22:08 | A stray Claude account row "two" (same login as "second") showed `usage_not_observed`. | None. |
| usage-summary-worst-only | 1 | 12-08 22:08 | `usage` shows only "worst of N accounts". Kevin wants every account listed by default. | Use `aiur-main accounts`. |
| conflict-not-told-to-live-worker | 1 | 12-08 22:08 | A base push made og PR #1540 conflict. Only ci-wait and human-review tickets get rebase rework. The rework then waited behind fresh tickets: still `awaiting_dispatch` 58 min later (PSI gate). | Host-steps rework. |
| dispatch_capacity_sample_unavailable | 1 | 12-14 15:55 | PC core daemon on f27f959aa6 never dispatched: AIMD envelope stuck at 1 "waiting for first fresh pressure sample"; CPU PSI and the load-average fallback were both "unavailable". Dispatch authorization was "allow" for 9 tickets; 0 agents after 25 min. | None; tickets left in `pc:todo`. |
| feature_edit_silent_noop | 1 | 12-14 17:04 | `feature edit --label` on an imported Build Order feature returns ok with empty results and changes nothing. | Board reads its own order file. |
| main-fix-ticket-quality | 1 | 12-15 10:10 | Covered by the brief (aiur #9053). | Closed as duplicate. |
| main-watch-false-green | 1 | 12-15 08:54 | Covered by the brief (aiur #9052). | Fix main by hand. |
| no-change-human-review | 1 | 12-14 17:22 | Daemon moved og #1858 to human-review as "last turn changed nothing" (its PR was merged). The workspace held an uncommitted root-cause fix and a new test from that same run. Work was lost from GitHub's view. | `decide.sh` requeue as `agent:todo`. |
| paused-daemon-cpu | 1 | 12-11 19:01 | A globally paused games daemon used ~1 core (103 %) and 3.6 GB with no work, and answered `:noconnection`. | Stopped its scope. |
| queue-hold-unobserved-blockers | 1 | 12-09 02:17 | Core queue held #1782 for 12 h (`build_queue_hold`) with 3 free slots. Its 5 blockers were all closed, but queue show said "dependencies unknown (blockers_not_observed)" and `tracker_observation stale (read_timeout)`. `queue recover` did nothing. `queue remove --queue` was refused. | Plain `queue remove 1782`. |
| queue-marker-write-deferred | 1 | 12-08 22:08 | Games queue adds said "marker write failed; retry is scheduled". Some adds were never applied. | Second pass. |
| queue_feature_gap | 1 | 12-14 15:46 | No CLI binds a queue to a feature (`feature: null`, no flag). A feature cannot hold the other daemon's tickets. | Queue name = feature slug in both daemons. |
| queue_move_churn | 1 | 12-14 15:46 | Moving a ticket between queues is refused ("already in queue X"). A move is remove + add, which rewrites the `agent:queued` label on GitHub. | Remove + add in a script. |
| queue_no_delete | 1 | 12-14 15:46 | No command deletes an empty queue: core had 23 lists and games 14, most fully closed. | Ranked old lists last. |
| cli_help_missing | 1 | 12-14 15:46 | `queue <verb> --help` and `feature --help` print only the verb list. | Read the docs reference. |
| rpc-noconnection-under-memory-pressure | 1 | 12-08 22:08 | RPCs return `:noconnection` while the BEAM runs. Cause: the games slice at 10 GB (memory pressure 98.7 %), from worker clones in /tmp. | Moved clones to disk. |
| rpc-timeout | 1 | 12-14 22:02 | `pause 2999` timed out 4 times with a 90 s RPC timeout. | `agent:paused` label by hand. |
| self_dependency_edge | 1 | 12-14 13:21 | aiur said "#2061 is now blocked by #2061". GitHub's blocked_by listed only #2939. | Inspect by hand. |
| set-max-agents-fails | 1 | 12-08 22:08 | `set max-agents 3` failed ("node is running") at load 122. A config edit hot-reload worked. This is the reverse of the older rule (only `set max-agents` took). | Edit `max_concurrent_agents`. |

### What these add beyond the brief
- **Silent work loss** (`no-change-human-review`): the daemon judged "changed nothing" from the PR, not the workspace. Uncommitted work was in the workspace.
- **The 12-15 signature appeared 11 h earlier** on og #1501 (12-14 13:22Z). A breaker keyed on signature would have caught it on day one.
- **Paused is not idle.** A paused daemon burned a core; a 14-hour-old daemon reached 7.4 GB and starved its own workers through a shared cgroup.
- **The cap control flips.** `set max-agents` was the only working lever on 11-14 and the failing one on 12-08. Neither path reports clearly which one applied.
- **The PC daemon on f27f959aa6** never dispatched because it never got a pressure sample. Admission has no fallback when PSI and load are both unreadable.
- **Queue writes** fail in four distinct ways: outcome unknown, deferred marker write, silent drop, refused move.

## Recovery-rule actions by `unstick.py` (12-01 to 12-15)

`unstick.py` is the timer that stands in for aiur #8394 (the brief names it). Its log shows how often each operator-only state occurred. Counts are log lines (one action can log more than one line) and distinct tickets.

| Rule | State it leaves | Lines | Tickets |
|---|---|---|---|
| 1 | `agent:error` / `agent:ci-red` idle 20 min: update branch, relabel to rework, `rework` with the failing job | 91 | 50 |
| 2 | human-review + draft PR whose checks all passed: `gh pr ready` | 41 | 30 |
| 3 | human-review 45 min with a merged PR and no Command: rework "post your review round" | 460 | 65 |
| 4 | human-review 60 min with no PR and no Command: rework "finish and open a PR" | 20 | 12 |
| 5 | 3+ "no-op turn limit" comments in 24 h: rework, then a fresh thread | 57 | 30 |
| 6 | `agent:todo` idle 120 min, no blocker, no agent: `--todo` | 177 | 64 |
| 7 | anything else STUCK: one line to the inbox | 113 runs skipped all actions because the fleet view was unavailable or stale | – |

- Lines per day: 131 (12-01), 486 (12-02), 392 (12-03), 352 (12-04), 58 (12-05), 51 (12-06), 68 (12-08), 16 (12-09), 2 (12-15). The drop after 12-09 is the daemon pause, not a fix.
- Rule 3 fired 460 times on 65 tickets: the same tickets were nudged again and again. A merged PR left in human-review is the most common stuck state.
- Rule 5's fresh-thread step failed 13 of 31 times ("no new thread after 3 min; is the ticket dispatchable?").
- Rule 6: `--todo` answered "queued 0" 17 times.
- 29 runs skipped rules 3 and 4 because open Commands were "unreadable or partial".
