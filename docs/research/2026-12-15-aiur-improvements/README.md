# aiur improvements: artifacts and research in one place (2026-12-15)

Every Claude artifact and local research write-up about aiur's problems and proposed improvements, copied here so agents that cannot open claude.ai artifacts (Codex) can read them. Artifacts were converted to Markdown without summarising; the first line of each names the source login, title, URL and last version date. Charts became data tables and diagrams became Mermaid where the page had them.

**Start here:** [HANDOFF.md](HANDOFF.md) (what this folder is, reading order, state on 2026-12-15, open threads). The final synthesis of five weeks of hourly meta-improve logs is [meta-improve-synthesis.md](meta-improve-synthesis.md): recurring problem classes ranked by cost and mapped to the brief's 10 candidates, and how a future self-improvement loop should work.

The two Claude logins are called "login A" and "login B"; host names, paths and addresses are replaced with neutral terms because this repo is public.

## Architecture and proposals

- [aiur-replaceable-core.md](aiur-replaceable-core.md) (login A, 2026-12-08): the architecture doc. Follows a request to a verified merge, names 12 replaceable components, and proposes a stateless Ticket Core that runs in shadow beside the live dispatcher before it takes any decision; build order R-01 onward.
- [aiur-factory-components-review.md](aiur-factory-components-review.md) (login A, 2026-12-15): review of all refactor/rewrite research. Diagnosis is coupling (one 104-field orchestrator GenServer, labels with 44 writers); recommends the repo's 67-id component registry as the single manifest, flags where Replaceable Core is stale or contradicts "orchestration last", and asks that each extraction delete the old path.
- [aiur-fleet-autopilot.md](aiur-fleet-autopilot.md) (login A, 2026-11-29): move the NUC's ~1,700 lines of host shell (merge, rework, dispatch, upgrades, alerts, clean-up) into one aiur `fleet:` config block of eight reconcile-loop capabilities, so the Executor keeps only judgment.
- [aiur-worker-sandboxing.md](aiur-worker-sandboxing.md) (login B, 2026-11-16): workers share the daemon's UID, home and network; close three critical paths now, keep credentials out of the sandbox behind a deny-by-default egress proxy, then bubblewrap by default with an opt-in microVM tier.
- [aiur-multi-repo-multi-machine.md](aiur-multi-repo-multi-machine.md) (login B, 2026-11-06, last edited 2026-12-02): context brief for a voice scoping session on where state lives and how priority works across repos and machines.

## Briefs and surveys from the 2026-12-15 Executor run

- [aiur-experience-brief.md](aiur-experience-brief.md): why aiur stops making progress, from one Executor's 12-hour run with two daemons; problems in order of cost.
- [aiur-research-brief-v2.md](aiur-research-brief-v2.md): research brief to make aiur stable and modular enough to come back (aiur is stopped on the NUC; work runs through the Codex driver): standalone runner seam, 10 feature candidates, ranking, state graph.
- [meta-improve-synthesis.md](meta-improve-synthesis.md): recurring problem classes from the hourly meta-improve logs (10-30 to 12-07), ranked by cost, with what held and the aiur component that removes each; verdict on the meta-improve loop itself.
- [HANDOFF.md](HANDOFF.md): handoff for the next agent or person.
- [executor-scripts-themes.md](executor-scripts-themes.md): survey of 1,078 off-main Executor and scratchpad scripts (84 % one-off) grouped by theme, each a place where aiur did not do what an operator needed.

## Merge throughput

- [ogm-merge-bottleneck-report.md](ogm-merge-bottleneck-report.md): core main was red 54.5 % of a week; proposes one landing queue that validates combined changes against current main, protects runner time for repairs and does less CI per landed PR; making Open Games public adds no throughput.
- [aiur-merge-inventory-pc.md](aiur-merge-inventory-pc.md) (from the PC, `~/.aiur/repo/aiur-team/aiur/executor/runs/`): what aiur's merge features actually do for OGM; they do not form a batch-and-bisect train (`reviewer: agent` arms auto-merge the repo disallows; the local queue holds under required hosted checks); five recommendations.

## Cost, quota and host resources

- [aiur-fleet-leverage-board.md](aiur-fleet-leverage-board.md) (login A, 2026-07-24): under weekly-quota billing cost is dispatches and re-runs, not tokens; ranked levers, chiefly circuit-breakers that ship disabled.
- [aiur-quota-waste-analysis.md](aiur-quota-waste-analysis.md) (login A, 2026-07-15): two months of Codex rollouts; top 10 tickets burn 48 % of quota, one high-effort day 47 %; improvement levers.
- [aiur-run-resource-analytics.md](aiur-run-resource-analytics.md) (login A, 2026-07-10): per-phase CPU of a 12-agent run; lint, not compile, is the CPU hog, so a build gate is not the lever.
- [aiur-github-budget.md](aiur-github-budget.md) (login A, 2026-08-22): GitHub API spend per identity and pool over 60 minutes, with a table of spend that buys nothing.
- [nuc-storage-retention.md](nuc-storage-retention.md) (login B, 2026-11-30): retention rules and a nightly purge with dry run and quarantine for worker workspaces and aiur trash (~1.3 TB); workspace retention belongs in aiur.

## Related research already in this repo (not copied)

- `docs/research/2026-12-09-codex-driver/plan.md` and `aiur-partial-use.md`: the Codex driver that runs tickets without aiur.
- `docs/research/2026-12-14-merge-throughput.md`: core merge throughput and CI speedups.
- `docs/research/2026-11-29-ops-root-causes/` (incl. `HANDOFF-aiur-architecture.md`, `tickets.md`): incidents and host scripts behind Fleet Autopilot.
- `docs/research/2026-11-29-cycle-time/deep/17-aiur-lifecycle.md`, `24-aiur-rewrite-question.md`, `24a-aiur-codebase-facts.md`, `20-merge-to-live.md`: ticket lifecycle, rewrite question, codebase facts.
- `docs/research/2026-12-09-aiur-blobs-baseline/timeline.md`, `docs/research/2026-12-12-e2e-ticket-time/`, `docs/research/2026-12-06-duplicate-work/`, `docs/research/2026-12-03-ogm-retrospective/`: baselines, end-to-end ticket time, duplicate work, retrospective.
- `docs/plans/2026-12-03-simplify-initiative/`: the simplify-and-stabilize plan.
- `nuc-findings/` in this folder: alerts, incidents, Codex driver runs, velocity and agent reports, written by a parallel agent.

## Left out on purpose

Dashboard and UI mocks (aiur Dashboard, all pages, Workflows/gateways, voice page, the "Aiur" design system), live queue boards (aiur build queue, aiur Build Queue), the stale Usage Monitor snapshot, the Dec 7 standup board and the "See what OGM and Aiur shipped" changelog: they show screens or status, not problems or proposals.

## Added 2026-12-15 13:05Z

- `artifact-locations.md`: every aiur artifact on both Claude logins, newest first. Marks the newest architecture doc (Aiur Replaceable Core, 12-08) and the current dashboard design canvas (12-04; a mock, there is no live dashboard artifact).
- `aiur-dashboard-design.md`: the aiur screens of that dashboard canvas as text, with its open design questions.
- `nuc-findings/`: NUC findings that were never checked in. Lessons (~120), alerts (15,244 over 14 days, by kind), incidents, Codex-driver run outcomes, velocity, and copies of agent reports. Start at `nuc-findings/README.md`.
- `exhibits/`: copies of the driver and workaround scripts the brief cites (codex-launch, fleet-tick, claude-headless, unstick, …). Where the brief names an exhibit file, it is in `exhibits/`.
