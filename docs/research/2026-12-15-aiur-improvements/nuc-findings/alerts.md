# aiur alert feed on the NUC, 2026-12-01 to 2026-12-15

Sources:
- core daemon e110d74831: `~/.config/aiur/e110d74831/open-game-maker/its-everdred_open-game-maker-*.alerts.ndjson`
- games daemon 940a3884be: `~/.config/aiur/940a3884be/open-games/its-everdred_open-games-*.alerts.ndjson`

Window: 2026-12-01 00:00Z to 2026-12-15 12:27Z. Names were grouped by replacing ticket numbers and hashes with `N` and `H`.
The aggregation script is reproducible: group by `name`, count, and take min/max `timestamp`.

## Totals

| | core | games |
|---|---|---|
| Alerts in window | 7,899 | 7,345 |
| Marked `needs_attention` | 3,118 (39 %) | 1,316 (18 %) |
| Caused by a GitHub "shared_budget" local hold (message text) | 996 | 1,013 |

Volume by day (core / games): 12-01 64/17, 12-02 138/77, 12-03 106/36, 12-04 51/23, 12-05 21/45, 12-06 42/17, 12-08 36/61, 12-09 19/24, 12-10 23/22, 12-11 55/15, **12-12 2,381/17, 12-13 1,412/1,357, 12-14 1,868/4,551**, 12-15 1,683/1,083.
The jump came when each daemon resumed after the 12-09 pause (core 12-12 04:57Z, games 12-13 02:16Z). Several kinds first appear at that moment: `system.ci.runner_queue`, `comment_wake_*`, `orchestrator.unresponsive`, `dispatch.cycle_stalled`, `supervision.degraded`.

## Top kinds, core (e110d74831)

| Kind | n | needs attention | First / last | Example message |
|---|---|---|---|---|
| system.ci.runner_queue | 1,841 | 0 | 12-12 / 12-15 | "CI runner queue: 0 queued pull_request runs …" (info, every few minutes) |
| ticket.N.agent.attention.comment_wake_state_unresolved | 935 | 0 | 12-12 / 12-15 | "Could not resolve the issue state ({:github, :local_hold, … reason: :shared_budget …})" (182 tickets) |
| ticket.N.agent.attention.comment_wake_state_update_failed | 718 | 0 | 12-12 / 12-15 | "The rework state update failed (… :shared_budget …)" (137 tickets) |
| system.github.quota.core.caller_ceiling.H | 642 | 642 | 12-04 / 12-15 | "caller pull_request_changed_paths is using 1050 points/hour (ceiling 1000)" (486 of them name this caller) |
| ticket.N.agent.attention.ticket_input_wake_failed | 497 | 497 | 12-03 / 12-12 | "Wake failed after 5 attempt(s): … :shared_budget …" (202 tickets) |
| system.orchestrator.unresponsive (+ .resolved 446) | 459 | 459 | 12-12 / 12-15 | "busy for over 15s with 1 messages waiting" |
| ticket.N.agent.attention.comment_wake_idle_issue | 173 | 0 | 12-12 / 12-15 | |
| system.github.quota.core.low (+ .resolved 148) | 148 | 148 | 12-12 / 12-15 | |
| system.dispatch.cycle_stalled (+ .resolved 105) | 107 | 107 | 12-12 / 12-15 | "Dispatch cycle has not completed for 120s (stage: :ci_poll, {:merged_comment, …})". Stages: `:dispatch_poll` 66, `:ci_poll` 16, unnamed 25. |
| ticket.N.pr.ci_recovery.evidence_unavailable | 97 | 97 | 12-01 / 12-13 | "CI recovery evidence_unavailable: … :shared_budget …" (96 tickets) |
| system.supervision.degraded | 87 | 87 | 12-12 / 12-15 | "SUPERVISION 220/221 — Aiur.TicketLedger.ReasonLabelRetirement DOWN" (all 87 name this child) |
| system.github.budget_broker_retry | 83 | 0 | 12-12 / 12-15 | |
| system.ci_readiness.not_ready | 79 | 79 | 12-12 / 12-15 | "inspection unavailable: configure operator-only AIUR_CI_READINESS_TOKEN" |
| dispatch.candidate_declined | 70 | 0 | 12-14 / 12-15 | dependency 42, github_budget_hold 9, fleet_capacity 4, build_queue_hold 4 |
| ticket.N.pr.ci_recovery.rerun_unavailable | 62 | 62 | 12-02 / 12-13 | |
| github.dispatch_authorization.ambiguous | 59 | 59 | 12-12 / 12-15 | 45 tickets (brief names one case; it is routine) |
| ticket.N.pr.ci_recovery.rerun_stuck | 53 | 53 | 12-02 / 12-14 | "No new head/workflow attempt within ten minutes" |
| ticket.N.agent.attention.agent_review_unarmed | 49 | 49 | 12-03 / 12-15 | "Agent review passed … but Aiur could not arm auto-merge (PR node id missing)" |
| ticket.N.agent.lifecycle_fence_expired | 48 | 48 | 12-01 / 12-14 | "Provider delivery fence expired after 120s … delivery is unconfirmed" |
| ticket.N.closed_lifecycle_labels | 43 | 0 | 12-14 / 12-15 | "Closed issue has stale or conflicting lifecycle labels" |
| ticket.N.pr.human_review_without_pr | 39 | 39 | 12-02 / 12-15 | "in human-review without an open pull request, so no CI or review can move it" |
| ticket.N.agent.attention.no_op_rework | 35 | 35 | 12-01 / 12-14 | |
| ticket.N.agent.draft_handoff | 33 | 33 | 12-01 / 12-14 | |
| ticket.N.pr.tested_head_stale | 29 | 29 | 12-02 / 12-15 | |
| ticket.N.merge.out-of-order | 28 | 28 | 12-02 / 12-15 | "merged; could not verify blocker(s)" |
| system.executor_takeover.N | 27 | 27 | 12-05 / 12-15 | |
| ticket.N.agent.attention.merge_terminal_write_failed | 26 | 26 | 12-09 / 12-14 | "Merged PR could not transition ticket to todo (operator_hold)" |
| ticket.N.agent.attention.merge_closing_evidence_missing | 23 | 23 | 12-02 / 12-14 | |
| ticket.N.agent.attention.merged_pr_reconciliation_failed | 23 | 23 | 12-02 / 12-15 | |
| ticket.N.merge.attribution_check_failed | 22 | 22 (critical) | 12-10 / 12-15 | "The merge carried no merger login … an unverified merge, not a detected unauthorized one" |
| ticket.N.agent.retry_exhausted | 20 | 20 | 12-02 / 12-15 | |
| ticket.N.agent.attention.decision-delivery-act-H | 13 | 13 | 12-14 / 12-15 | "remains actionable after decision_dispatch_timeout" |
| system.dispatch.unlabelled_supply | 7 | 7 | 12-15 / 12-15 | "Open tickets without an agent:* label (4)" |
| system.github.quota.core.exhausted | 6 | 6 (critical) | 12-12 / 12-15 | "0 of 5000 requests remaining" |

## Top kinds, games (940a3884be)

| Kind | n | needs attention | First / last | Note |
|---|---|---|---|---|
| system.ci.runner_queue | 3,272 | 0 | 12-13 / 12-15 | info heartbeat |
| dispatch.candidate_declined | 1,160 | 0 | 12-14 / 12-15 | **`model_fallback_waiting` 970** (12-14 16:39Z to 21:59Z, ~300/h at peak), higher_priority_pending 79, dependency 70, build_queue_hold 27 |
| ticket.N.agent.attention.comment_wake_state_unresolved | 664 | 0 | 12-14 / 12-15 | shared_budget hold |
| system.orchestrator.unresponsive | 330 | 330 | 12-13 / 12-15 | |
| ticket.N.agent.attention.ticket_input_wake_failed | 285 | 285 | 12-08 / 12-14 | 119 tickets |
| ticket.N.agent.attention.comment_wake_idle_issue | 186 | 0 | 12-14 / 12-15 | |
| ticket.N.agent.attention.comment_wake_state_update_failed | 161 | 0 | 12-14 / 12-15 | |
| system.dispatch.cycle_stalled | 92 | 92 | 12-13 / 12-15 | `:dispatch_poll` 53, `:ci_poll` 28 |
| system.ci_readiness.not_ready | 57 | 57 | 12-13 / 12-15 | |
| ticket.N.agent.attention.dispatch-selection-stalled | 42 | 42 | 12-08 / 12-14 | "selected 3 times without starting" (42 tickets) |
| ticket.N.agent.lifecycle_fence_expired | 33 | 33 | 12-01 / 12-14 | |
| ticket.N.agent.attention.merge_closing_evidence_missing | 33 | 33 | 12-03 / 12-12 | |
| ticket.N.agent.attention.agent_review_unarmed | 32 | 32 | 12-03 / 12-15 | |
| ticket.N.agent.attention.decision-delivery-act-H | 31 | 31 | 12-12 / 12-15 | 24 tickets |
| ticket.N.merge.out-of-order | 25 | 25 | 12-02 / 12-15 | |
| ticket.N.pr.tested_head_stale | 24 | 24 | 12-01 / 12-15 | |
| ticket.N.agent.draft_handoff | 24 | 24 | 12-01 / 12-14 | |
| ticket.N.pr.human_review_without_pr | 21 | 21 | 12-02 / 12-14 | |
| ticket.N.agent.retry_exhausted | 20 | 20 | 12-01 / 12-15 | |
| ticket.N.skills.blocked | 8 | 8 (error) | 12-06 / 12-14 | "Mandatory skills block dispatch: over preload_max_bytes: 99976/98304 bytes (gm-core 27111, …)" |

## What the feed shows beyond the brief

1. **The shared GitHub budget is the largest single cause of alerts.** About 2,000 alerts (996 core, 1,013 games) are a `:shared_budget` local hold. Comment wakes, ticket-input wakes and CI-recovery evidence all fail on it. 202 core tickets had a wake fail after 5 attempts.
2. **One aiur caller exceeds its own ceiling.** `pull_request_changed_paths` ran at 1,050 to 1,108 points/hour against a 1,000 ceiling. It produced 486 of the 642 caller-ceiling alerts. The core quota hit 0 of 5,000 six times (12-12 to 12-15).
3. **The orchestrator is busy more than 15 s about 800 times** (459 core + 330 games) since 12-12. The dispatch cycle stalled 199 times, mostly in `:dispatch_poll` and `:ci_poll`. This matches the slow CLI in the brief and gives the stage names.
4. **One supervised child stays down.** `Aiur.TicketLedger.ReasonLabelRetirement` was DOWN in 87 core alerts over 3 days. Nothing restarted it.
5. **`model_fallback_waiting` declined 970 dispatches in 5 hours on 12-14.** The fallback path existed but waited, and logged a decline about every 12 s at the peak hour.
6. **Auto-merge arming fails on these repos.** 81 `agent_review_unarmed` alerts ("PR node id missing"). The merge-bottleneck report (copied in `reports/`) adds that GitHub refused 26 arm attempts with "Auto merge is not allowed for this repository". aiur keeps trying a feature the repo has turned off.
7. **A merge with no recorded merger login raises a critical alert.** 33 `attribution_check_failed` alerts, each saying it is "not a detected unauthorized one". Critical severity on a known-benign case trains operators to ignore critical alerts.
8. **CI readiness is never ready** (136 alerts) because an operator-only token is not set. The alert repeats instead of reporting a config gap once.
9. **Merged PRs strand tickets.** `merge_terminal_write_failed` (39), `merge_closing_evidence_missing` (56), `merged_pr_reconciliation_failed` (25), `human_review_without_pr` (60) and `terminal_ci_wait` (29) all describe a ticket whose PR merged but whose state did not move. This is the same state as `unstick.py` rule 3 (460 nudges; see `incidents.md`).
10. **Decision delivery times out.** 44 `decision-delivery-act` alerts ("remains actionable after decision_dispatch_timeout") on 27 tickets. Candidate 7 in the brief, now with numbers.
11. **Most volume is info noise.** `system.ci.runner_queue` alone is 5,113 lines (34 %) and always says 0 queued.

## The Executor's inbox (`HS_ATTENTION` lines in the scratchpad `aiur-replies.md`)

901 lines from 12-05 to 12-15 (older lines rotated out). Most are OGM product checks. The aiur-relevant ones:

| Pattern | Count | Dates | What it shows |
|---|---|---|---|
| "open-games fleet idle with a usage floor held" | 137 | 12-05 to 12-08 | `AGENTS 0/6 (binding: has not polled yet (ceiling: AIMD envelope 1))` on a 5 % Codex floor. No failover to Claude until a manual swap. |
| AIUR-SWAP-UNMARKED | 29 | 12-06 to 12-08 | A built release not swapped because no SAFE mark existed. |
| STUCK `<repo>#N agent:<state>` | 29 | 12-05 to 12-06 | human-review 17, in-progress 3, todo 3, rework 3, ci-wait 1, error 1. |
| unstick "no rule matched" | 113 | 12-05 to 12-09 | Includes 13 `design_required` and 6 `build_queue_hold` silent holds. |
| ORPHAN-SERVER | 7 (4 aiur workspaces) | 12-05 | Worker build servers alive hours after the worker. |
| EXECUTOR-QUESTION | 4 | 12-05 to 12-06 | Blocking Commands waited 37–91 min. |
| relay: push guard refuses every push | 2 | 12-05 | "GitHub push guard cannot inspect competing repository context". |

Not aiur: game-health P0s (1,513), publish failures (141), post-deploy checks, disk.
