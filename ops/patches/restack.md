# Stacked pull request rollout

The core batch runner can reconcile a PR after its parent has merged and GitHub has retargeted the PR to main. Enable it
only after the Executor has checked the host's branch consumers and arranged CI for PRs on every base. In the trusted checkout's
`~/.config/ogm/env/core-batch.env`, set `CORE_BATCH_RESTACK=1`; the existing batch lock also protects the restack pass.
Run `executor/core-batch.sh --dry-run` first to inspect eligible stacks without changing PRs or branches.

The pass uses merged PR metadata and base-change history to find parents, checks that the parent's changes are still on
main, and prepares every open descendant in a scratch repository. Each new head retains its original head as an ancestor;
the heads are pushed atomically with an exact lease for each branch. A conflict leaves the branches alone and posts a
rework note. A rejected push leaves every branch alone and is retried or reported according to its recorded intent. A
successful push triggers `synchronize` so the new head can receive CI. Unresolved stacks are held out of the batch.

The pass does not change PR bases. Existing PRs still targeting a merged branch need GitHub's automatic retargeting or
coordinated manual retargeting: the available PR update API does not protect a concurrent base edit with a branch lease.

Only same-repository branches with unambiguous parent metadata are rewritten. Forks, shared head branches, known
retargets with missing history, parents not provably on main, and searches returning 100 closed PRs are deferred. A PR
first seen on main without a base-change event cannot be distinguished from one opened on main; if GitHub delays the
event, this pass cannot hold that PR. Receipts in the batch state directory prevent repeating a completed retarget and
duplicate conflict notes. `--dry-run` does not write receipts or comments.

Before enabling this in production, the Executor must:

1. Check the live core and open-games Executor scripts and workers for reliance on merged head branches. The tracked
   core batch and single-PR drain were inspected here, but host-local scripts and the open-games checkout were not.
2. Enable automatic branch deletion in both repositories only after that check. Both settings were still off when
   inspected on 2026-12-15.
3. Update the Executor-owned `ci.yml` so the required check runs for non-main PR bases and after a base change. Keep
   ordinary PR body edits from cancelling an in-flight check; the existing workflow excludes `edited` for that reason.
4. Update the live core and open-games worker prompts to branch from main and declare dependencies unless a ticket asks
   for a stack. The tracked game-repository template covers newly generated prompts only.
5. Verify a two-PR stack in an approved test repository: merge the bottom PR, confirm the top retargets and gets a new
   required check against main, and verify its eventual merge. This change was tested with local Git fixtures only.

To disable the pass, remove `CORE_BATCH_RESTACK=1`; the next timer run picks up the change. Do not remove the receipt file while
the pass is enabled: doing so can cause old retargets to be processed again.
