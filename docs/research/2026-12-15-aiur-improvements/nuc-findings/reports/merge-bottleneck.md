You are a research agent for the OGM Executor on the NUC (core repo ~/games/open-game-maker-2000 = GitHub its-everdred/open-game-maker, PUBLIC since 2026-11-02; games repo ~/games/open-games = its-everdred/open-games, PRIVATE; aiur daemons: core instance e110d74831 run with `aiur-main` from the core checkout, games instance from ~/games/open-games; executor scripts in ~/.aiur/repo/its-everdred/open-game-maker-2000/executor/). Read-only research: change no repo settings, merge nothing, push nothing; write your report to the file named below.

## Kevin's question (2026-12-15)
"We write code considerably faster than we're able to merge it. We've had a few days of being stuck waiting on PRs to merge and dealing with the downstream effects of an outdated main while new tickets continue to ship. Is it CI? Would open-sourcing Open Games (more CI resources) help, and how much? Are there aiur tools or agent scripts that already exist for this that we're not using (he built sophisticated merge-queue features into aiur)? Give a perspective on how to optimize this by an order of magnitude or more."

## Known so far (verify, don't trust)
- Core merges need GitHub Actions `required` green (ruleset 26376924, non-strict, admin bypass REMOVED 12-15 04:05Z). Core CI ~31 min green run, jobs queued 8–16 min (up to 42) at ~11 jobs/run vs ~20 concurrent; main was red most of 12-13..12-15 (13 PRs merged past red via admin bypass); main-red causes fixed by #3053 and #3061 (incl. #3059). Prior study: `git show origin/research:docs/research/2026-12-14-merge-throughput.md`. In-flight CI speedups: #3054 (build once + affected suites), #3058 (duration-balanced web shards), #3064 (gm-cli 3 shards).
- Open-games merges do NOT use GitHub CI as the gate: executor/og-batch.sh / host-steps.sh run per-game local CI on the NUC (og-merge-batch-*.log in the executor dir). Quantify what making open-games public would and would not change.
- aiur has build queues (`aiur-main queue show </dev/null`), start_on pr_merged/pr_opened, automerge/ship-on-green timers (executor/automerge.sh, ship-on-green.sh), og-batch merge-queue pattern (main + all PRs, bisect), conflict-aware dispatch requested (aiur-team/aiur#9049). aiur source: ~/github/aiur (docs/, CHANGELOG, config schema: look for merge_queue / merge / batch / speculative / train / auto_rebase / stack keys); release in ~/.aiur/ogm-release.

## Measure (last 7 days, both repos; gh with ≥2 s between calls: GitHub's secondary rate limit tripped at 06:22Z)
1. Flow: PRs opened/day vs merged/day; open-PR count over time; median and p90 time PR ready → merged; split of that time into (a) waiting for CI to start, (b) CI running, (c) red waiting for a fix, (d) waiting on rebase/conflict, (e) waiting for a merge action.
2. Red causes per failed `required` run: PR's own fault / main already red / flake / conflict / infra (runner, timeout, cancelled). Count reruns.
3. Main health: % of time main was red; PRs blocked per red hour.
4. Conflicts: PRs needing ≥1 rebase; hottest files (git log --name-only of merged PRs); tickets dispatched off an outdated main.
5. CI capacity: actual concurrent jobs, queue wait per job, runner-minutes/day; what GitHub plan concurrency limits apply to a public vs private repo on a personal account; whether self-hosted runners on the NUC or the mostly idle PC would add capacity.

## Inventory
Every aiur merge-related feature/config key and every executor script that addresses merging (automerge.sh, ship-on-green.sh, og-batch.sh, og-merge.sh, local-ci.sh, host-steps.sh, the `ogm-conflict-watch` service, drain-v3r): what it does, whether it's enabled for core / games now, evidence it ran in the last 48 h.

## Deliver
Write ~/.local/state/ogm/research-agents/merge-bottleneck-report.md. Lead with the answer: the #1 bottleneck with numbers, then a ranked plan for ≥10× merge throughput (each item: expected effect with arithmetic, cost, owner layer aiur/core/games, and whether it exists already but is unused). Explicitly answer "would making open-games public help, and by how much?". End your output with a 5-line executive summary.
