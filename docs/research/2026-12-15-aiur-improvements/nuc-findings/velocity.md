# Fleet velocity on 2026-12-15, and the effect of each change

Sources: `~/.local/state/ogm/velocity/velocity.jsonl` (6 hourly samples), `~/.local/state/ogm/velocity/changes.md` (change log), `velocity.py` (the sampler; GitHub only, no aiur reads). The sampler was built that morning (prompt and result in `reports/velocity-metric.*`).

## Samples

| UTC | Core merged 1 h / 24 h | Core median / p90 merge time (h) | Core open PRs / non-draft / conflicting | Main latest CI | Main green % 24 h | Games merged 24 h | Board done / total |
|---|---|---|---|---|---|---|---|
| 06:55 (baseline) | 3 / 44 | 5.05 / 46.4 | 14 / 10 / 1 | no verdict | 0 | 20 | 85 / 202 |
| 07:50 | 2 / 44 | 4.69 / 46.4 | 14 / 10 / 1 | no verdict | 0 | 19 | 85 / 202 |
| 08:50 | 5 / 49 | 4.92 / 48.6 | 9 / 5 / 0 | no verdict | 0 | 19 | 85 / 202 |
| 09:50 | 1 / 49 | 4.45 / 46.4 | 9 / 5 / 0 | no verdict | 0 | 20 | 85 / 202 |
| 10:50 | 1 / 50 | 4.34 / 46.4 | 8 / 4 / 0 | failure | 0 | 17 | 85 / 202 |
| 11:50 | 3 / 52 | 4.69 / 46.4 | 7 / 1 / 0 | no verdict | 0 | 18 | 85 / 202 |

Two metrics could not be computed. The sampler records why:
- Main latest CI conclusion: "The latest main CI run has no conclusion yet" in 5 of 6 samples.
- Median PR CI wall time: "Successful PR CI history exceeds GitHub's 1,000-run search cap".

## Changes and measured effect

| UTC | Change | Expected | Seen in the samples |
|---|---|---|---|
| 07:08 | core `main_watch.on_red`: alert to `dispatch_fixer` | main green 45 % to 90 %+ | Main green stayed 0 %. The fixer did not fire on the first red (aiur #9052), and when it did fire its tickets were duplicates (aiur #9053). |
| 07:12 | Stopped the Executor's merge-watch poller (one fewer lander, ~30 API calls/h) | fewer API-limit stalls | Core quota still ran low (alerts until 06:17Z) and hit 0 at 06:39Z before the change; no exhausted alert after it in the window. Merge latency unchanged (4.3 to 4.9 h). |
| 08:05 | Finding: 16 of the last 25 main CI runs were cancelled | – | Explains "main green 0 %": each merge cancels the pending main run, so main rarely gets a verdict. |
| 10:15 | Finding: NUC aiur Codex workers had all failed since 00:47Z | – | NUC aiur throughput was zero for ~9.5 h. Core still merged 44 to 52 PRs per 24 h through the window, from PC workers, Codex Cloud and the driver. |
| 10:27 | Fix: Codex account skills dir pointed at a mirror without `node_modules` | NUC fleet 0 to 5 agents | Thread start 2.9 s; core #3062 started in 5 s. Too late in the window for a merge-rate change. |

## Context from the merge-bottleneck report (copied in `reports/`)
- Core main's latest completed verdict was red for 91.6 of 168 hours (54.5 %), with one 41.3-hour stretch.
- 260 failed PR runs on 135 branches started while main was red.
- Core reached 20 concurrent hosted jobs; one job queued 143 minutes. Green-to-merge took 1.6 minutes median, so landing itself was not slow once CI was green.
- A modelled batch of 12 clean PRs per 24-minute run at 90 % productive time gives 648 merges/day, 10.1 times the observed core rate.

## What this adds beyond the brief
- The aiur fleet being down for 9.5 h did not show in merges per 24 h. Merge rate was bounded by main health and hosted CI, not by worker count. A velocity metric that counts merges will not detect a dead fleet; one that counts dispatched or running agents per daemon will.
- `main_watch` reads "no verdict" as green, and the sampler reads it as "no conclusion" in 5 of 6 hours. Under steady merging, "unknown" is the normal main state. Any aiur main-health or drain feature must treat unknown as its own state.
- GitHub's 1,000-run search cap blocks a basic CI-time metric on an active repo. aiur's own analytics would need its own run store.
