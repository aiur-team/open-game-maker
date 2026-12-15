Built and verified the [collector](/tmp/ogm-velocity.qNb4dYvb/velocity.py), [hourly :50 timer](/tmp/ogm-velocity.qNb4dYvb/ogm-velocity.timer), and [oneshot service](/tmp/ogm-velocity.qNb4dYvb/ogm-velocity.service). Recorded one [live baseline](/tmp/ogm-velocity.qNb4dYvb/velocity.jsonl) in staging. **Installation and activation are blocked** because the sandbox returned `approval request failed` for the home-directory writes.

Core merge latency was 5.05 hours median and 46.39 hours p90 across 44 PRs, measured from first readiness or creation for PRs that were never drafts. The latest main CI run had no conclusion yet. The PR CI wall-time median is `null` because the eligible history exceeded GitHub’s 1,000-run query cap. [GitHub Actions API](https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow)

```text
Snapshot (UTC) | Merged/24h core/games | Core median merge | Main green/24h | Open non-draft core/games | Board done
Now 2026-12-15T06:55:09+00:00 | 44/20 | 5.05h | 0.0% | 10/0 | 85/202
Baseline 2026-12-15T06:55:09+00:00 | 44/20 | 5.05h | 0.0% | 10/0 | 85/202
24h ago (no sample) | — | — | — | — | —
```
