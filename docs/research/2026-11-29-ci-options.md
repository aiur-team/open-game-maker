# CI cost and performance options

**Prepared 2026-11-30. Estimate only.** This compares the current local CI fleet (NUC + PC), private-repository GitHub Actions, and CircleCI. It recommends an experiment; it does not authorize a migration, a purchase, or a repository visibility change.

## Recommendation

Keep merge-gating CI on the current local fleet for now. Do not move `open-games` onto GitHub-hosted Actions in its current state: its private-repository Actions runs fail before assigning a runner, and enabling a paid plan would still leave the branch-protection plan requirement to resolve. Do not make `open-game-maker` public to obtain free hosted minutes; it is already public and already gets those minutes.

The largest measured savings are workflow changes, not a provider swap: core CI is about 29 minutes per green run and 53 minutes from PR-ready to green on the median ticket; sharding, retries and fail-fast lint are estimated to lower a run to 10–12 minutes. For games, normal PRs already test only their own game; the major waits are the shared merge lock and serial publishing. A new CI provider does not fix either by itself.

If hosted CI remains desirable, run a bounded, non-required Actions pilot on `open-games` only after an owner confirms the account's plan/billing setup and required-check protection. Compare 30 days against the local baseline, including run time, queue time, failures, reruns, artifacts and cost. Keep local CI authoritative during the pilot. Revisit CircleCI only if Actions cannot meet the measured concurrency or plan constraints.

## Current workload and observed performance

### Core (`its-everdred/open-game-maker`, public)

The 2026-11-29 run study covers Nov 15–29. It found:

- 2,494 workflow runs in the sample window. The latest-attempt PR `ci` runs had a 33.1% failure rate; first-attempt green runs reached a 29.1-minute median by Nov 28–29 (p90 33.3 minutes).
- A median-path ticket spent 53 minutes from PR-ready to green (p90 163) over about two CI runs. The first run on a branch was green 56% of the time, red 28%, and cancelled by a newer push 16%.
- The green run is dominated by sequential work: browser tests 24.1 minutes median, workspace 18.1 minutes, ops shell 3.4 minutes. Install took 7 seconds and job queueing was at most 5 seconds in the sample. Browser test packages run one at a time; there is no sharding or retry policy.
- The repo is public, so standard GitHub-hosted runner compute is free. This is already the case; changing providers cannot reduce a zero compute bill. Public CI also does not establish private-game code or release protection.

The source study's proposed sharding, retries and fast-fail lint estimate is 10–12 minutes per run and 20–25 minutes ready-to-green, with increased parallel runner demand. Treat this as an engineering estimate, not a measured result.

### Games (`its-everdred/open-games`, private)

The research window contained at least 2,000 GitHub Actions runs. Every observed run failed in 0–128 seconds; the sampled `required` job failed in 2 seconds without a runner assignment. This is a configuration/plan gate, not evidence of hosted-runner test time. The working CI path is local through the host's `og-local-ci.sh` / merge pipeline.

When the local CI does run, an install-complete to final-build one-game run has an 11.3-minute median (p90 23.8), and a four-game run has a 17-minute median (p90 42.5). PR-ready to CI-start wait in the batch era had a 57-minute median. Before the Nov 28 outage, 52% of that waiting time overlapped a core-bump lock hold. Publishing also runs under the shared merge lock. Moving the same scripts to hosted runners could improve isolation and parallel capacity, but it would not by itself remove the queue, lock, repeat-build or publish costs.

The requested facts are: `open-games` is private; the ticket reports that hosted Actions runs fail on billing; the sampled run confirms a failed job with no assigned runner and no steps; and the project requires branch protection with required checks. The sample does not isolate billing as the precise runner-assignment cause. GitHub documentation currently lists protected branches for private repositories on Pro, Team, Enterprise Cloud or Enterprise Server; it lists public repositories as eligible on Free. Therefore any private Actions path must budget for both an Actions-enabled account with enough included/paid compute and a plan that supports required-check branch protection. Do not assume the repo can be made public: that is outside this study's authorization and may expose game IP.

## Options and cost model

Provider policies and prices below were checked on 2026-11-30. Dollar figures are USD. A “CI minute” below means one runner busy for one minute; parallel jobs multiply billed compute even when wall-clock elapsed time falls.

| Option | Direct compute cost | Wall time and queue | Maintenance and risks | Fit |
|---|---|---|---|---|
| Current NUC + PC local CI | No new cloud bill. Economic cost is power, hardware depreciation, and operator/Executor maintenance; these inputs were not available, so a dollar figure would be invented. Existing measurement: single-game 11.3 min median, four-game 17 min median, but a 57 min median PR-ready wait in the batch era. | Queue and lock dominate: shared merge lock, core bumps, serial publish, and one loop that also handles visual captures. Parallelism is bounded by host load. | Highest host care: runners, worktrees, disk, credentials, restarts, logs and queue scripts. Code and artifacts remain on controlled hosts. | Best short-term economics and privacy; fix workflow/locks first. |
| GitHub Actions, private `open-games` | The private Actions workflow is currently nonfunctional. GitHub's current allowance is expressed as a dollar compute balance: Free for organizations $12/month, Team $18/month; standard Linux is $0.006/minute, so those allowances are roughly 2,000 and 3,000 runner-minutes before overage, if eligible and billing is configured. At 29.1 min/run, that is roughly 69 or 103 one-run equivalents; a workflow with concurrent jobs spends the sum of their runner-minutes. Storage/artifacts are separate and small allowances may matter. | Hosted runners can parallelize independent jobs and remove the local host queue, subject to account concurrency and workflow design. No measured hosted game duration exists; local 11–17 min figures are only proxies. | Low-to-medium ops once working; workflow YAML, cache correctness, artifact retention, permissions, billing alerts, and runner queue need ownership. Code goes to a third-party hosted execution environment. | Worth a no-cost/low-cost pilot only after billing and required branch protection work. No migration is recommended now. |
| CircleCI | CircleCI's Free plan advertises 30,000 credits/month for private repositories. Docker Small costs 5 credits/minute and Medium (2 CPU) 10 credits/minute. That is about 6,000 Small or 3,000 Medium runner-minutes/month before other credit charges. If one CI run consumes 29.1 Medium runner-minutes, the allowance covers about 103 one-run equivalents; a 4-job parallel run consumes the total of all jobs, not its wall time. Paid overage/plan price must be checked in the account before use; this estimate does not select a paid plan. | Independent jobs can run concurrently if the plan's concurrency allows; queue and runtime depend on resource class, cache hits and workflow migration. No local workload has been measured on CircleCI. | Medium migration cost: duplicate workflow/config, secrets, status-check wiring, cache/artifact policy, incident paths, and another vendor surface. Free-plan seats/credit rules can change. | Not justified over Actions without a pilot showing lower wall time or better reliability at comparable cost. |

### Monthly cost scenarios

The current studies do not include a complete monthly run count for each games workflow or a stable average number of jobs per workflow. Use the following formula instead of a false precision forecast:

`monthly runner-minutes = workflows/month × sum(runner minutes for every job in one workflow)`

At the observed core workload scale, a simple upper-bound planning example is 100 one-run equivalents/month at the current 29.1-minute median: 2,910 runner-minutes. This costs about **$17.46** on standard Linux after included balance, before storage and any plan charge; the Team $18 compute allowance almost exactly covers it. At a proposed 11-minute run, 100 equivalents use 1,100 runner-minutes, about **$6.60**, within the current $18 allowance. These examples exclude reruns, cancellation overlap, artifact storage and workflows with multiple concurrent jobs, and the public core repo's actual standard-runner compute remains free.

For CircleCI Medium, 100 single-job equivalents at 29.1 minutes use 29,100 credits, within the advertised 30,000-credit private-repo Free allowance by only 900 credits; at 11 minutes they use 11,000 credits. Each additional job adds its own resource-class credits, and extra active users, storage, Docker layer caching or other billable features can change the result. Verify the live plan and usage meter before any pilot.

## Decision and next measurement

**Recommendation: keep local games CI; tune CI shape before changing provider.** For core, use the existing public Actions setup and prioritize targeted test selection, safe parallel shards, retries for known browser flakes and a fast-fail lint job. For games, measure the effect of releasing the merge lock before publishing, reuse the tested build, and reduce no-op core-bump suites before migrating runners.

If a private hosted comparison is still wanted, the next step is an owner-approved Actions pilot that does not gate merges: first establish that the account can run Actions for this private repo, that the account has branch protection for private repos, and that billing limits/alerts prevent unexpected spend. Then compare a representative 30-day sample against local runs. CircleCI should enter that trial only if the Actions pilot fails a stated wall-time, reliability, or cost target.

## Method and limits

- Local evidence: `docs/research/2026-11-29-cycle-time/deep/14-core-ci.md` and `deep/15-games-ci.md` from `origin/research` at `845cd89618cf9741a42a694eb2ee9f3f854b46bb`; those are read-only measurements through Nov 29, not re-run in this ticket workspace.
- Repository visibility: queried GitHub API on Nov 30; `open-game-maker` is public and `open-games` is private. A sampled `open-games` Actions job had no assigned runner and failed before steps.
- Provider references: [GitHub Actions billing and usage](https://docs.github.com/en/actions/concepts/billing-and-usage), [GitHub Actions billing rates and included compute](https://docs.github.com/en/billing/concepts/product-billing/github-actions), [GitHub private-repository branch protection eligibility](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/managing-a-branch-protection-rule), [CircleCI pricing](https://circleci.com/pricing/), and [CircleCI credit price list](https://circleci.com/pricing/price-list/).
- The local NUC/PC energy, acquisition and support costs are not in the measurements, so local dollars are left as a formula rather than guessed. The PC visible to this workspace is an i9-11900K/32 GiB Linux host; the NUC's exact CPU, memory and electricity rate were not verified. Hosted runtimes are not measured and are not presented as forecasts.

