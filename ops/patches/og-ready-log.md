# Ready and batch-start log (merge-lock wait)

This host change (core #2076) records when each game PR is ready and when its batch starts, so
`scripts/meta/core-bump-metrics.py` can report `[B5] game PR ready -> batch start` (n, median, p90, max).

The change is one call to `og-ready-log.sh` in `host-steps.sh` and one in `og-batch.sh`. It ships as a helper plus
these steps, not as a context diff, because the live scripts are not in this repository.

## Install

Install after this change merges, from a copy of the executor directory:

1. Copy `og-ready-log.sh` beside `host-steps.sh` and `og-batch.sh` and make it executable.
2. **Ready.** Find the loop where `host-steps.sh` reads `gh pr list` and collects the ready Open-Games PRs as
   `<pr>@<head sha>@<branch>` arguments for `og-batch.sh` (non-draft, head not yet in `host-steps.done`). In that loop, for each such
   PR, add:
   `"$D/og-ready-log.sh" ready "$P" "$SHA" || true`
   (use the loop's own PR and head variables). This call must run on every pass, including passes where
   `.og-merge.lock` is held and no batch starts. If the `flock -n .og-merge.lock` check comes before the listing,
   move the check below the listing, so a PR's ready time is its first sighting and not the end of the lock wait.
   The helper ignores a repeat sighting of the same PR and head.
3. **Batch start.** In `og-batch.sh`, directly after the line that takes the merge lock
   (`exec 9>"$D/.og-merge.lock"; flock 9`), add:
   `"$D/og-ready-log.sh" batch-start "$ID" "${@%%@*}" || true`
   This logs the batch when it actually holds the lock, not when host-steps launches it: a bump can take the lock
   between host-steps' `flock -n` check and og-batch's blocking `flock`. `$ID` is the batch id og-batch already uses,
   and `"${@%%@*}"` is the PR number of each `<pr>@<head>@<branch>` argument.
4. Run `bash -n host-steps.sh og-batch.sh og-ready-log.sh` in the copy. Stage the files beside their destinations, rename them into
   place, and restart `ogm-host-steps`.

The helper writes `og-ready.log` beside itself (override with `OG_READY_LOG`). Each event is one `>>` append:

```
<iso> ready <pr> <head>
<iso> batch-start <batch id> <pr> <pr>...
```

## Check

After installation, wait until 10 game PRs have been batched, then run
`scripts/meta/core-bump-metrics.py --start <install time>` on the host. The `[B5]` line must show `n` of 10 or more,
and its median should be at or below the `[B3]` upper bound.
