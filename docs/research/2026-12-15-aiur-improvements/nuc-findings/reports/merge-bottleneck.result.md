[Read the completed merge bottleneck report](/tmp/ogm-merge-research.A1Zh2QJm/merge-bottleneck-report.md). The workspace approval service rejected the write to `~/.local/state/ogm/research-agents/` with “approval request failed,” so I saved a verified copy in `/tmp`.

The report accounts for all 427 failed core `required` runs. Individual causes remain unassigned for 167 PR runs, and Games has no continuous main-only CI history from which to calculate red time.

1. **Core’s biggest bottleneck was a red integration base.** Main’s latest completed CI verdict was red for 91.6 of 168 hours.
2. Hosted CI compounded the delay. Core reached 20 concurrent jobs, one job queued for 143 minutes, and green-to-merge took 1.6 minutes median.
3. **Making Open Games public adds zero hosted slots and saves zero minutes on its current NUC merge gate.** Games merged 250 PRs on 243 arrivals.
4. Core already has an unwired batch lander and isolated PC runner support. Pilot them with one protected landing path and keep the hosted `required` gate.
5. **Twelve clean PRs per 24-minute batch at 90% productive time models 648 merges/day, 10.1× the observed core-main rate.** That capacity depends on reducing duplicate CI and having enough independent, ready PRs.
