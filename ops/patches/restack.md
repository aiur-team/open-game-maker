# Stacked pull request rollout

The core batch runner reconciles a PR after its parent has merged and GitHub has retargeted the PR to main. The core
required workflow runs on PRs on every base. After retargeting, the Executor pushes the reconciled head and the
`synchronize` event tests that head against main. Routine PR description edits stay outside the CI trigger.
CI runs on non-main bases before cutover, with the final `required` result held red until the Executor enables
the repository variable `OGM_STACKED_PR_CI=1`.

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

## Production cutover

1. Before enabling green checks on non-main bases, follow the [core batch cutover](core-batch.md#cutover). The legacy live
   `ship-on-green.sh` and `automerge.sh` can select a green PR on any base. Retire both before enabling all-base CI.
   Use the trusted checkout, set `CORE_BATCH_RESTACK=1` in `~/.config/ogm/env/core-batch.env`, and point
   `CORE_BATCH_QUEUE_FILE` at the Executor's ranked ticket file while the Aiur daemon is paused. Run
   `executor/core-batch.sh --dry-run` with the service environment. The existing batch lock protects the restack pass.
2. Update `.aiur/prompt.md` in both live worker source checkouts, core and Open Games. The Executor's
   `agent-context.sh` prints those locations and the Codex launcher renders the same files. Replace the last sentence
   of **Step 0** (beginning “Always branch from fresh origin/main”) with the following. Apply the same explicit-ticket
   condition to the direct-blocker exception in the launcher's `codex-driver/aiur-sections.md` and to the
   `--base main` default in `codex-driver/driver-overrides.md`. Since the driver override takes precedence,
   it must allow the prerequisite PR's head as the base when the ticket explicitly asks for a stack. Verify both
   rendered prompts include the default and that exception. The tracked game-repository template covers new prompts.

   > Start your branch from fresh `origin/main` and declare prerequisites as ticket dependencies. Stack your PR on
   > a prerequisite branch only when the ticket explicitly asks for a stack.

3. Run the two-PR proof below in an approved test repository with the same workflow, automatic deletion enabled, and
   the intended merge mechanism. Set `OGM_STACKED_PR_CI=1` there after its base-aware merge runner is active.
   Include the batch merge path if the parent will land indirectly through a batch.
4. After the CI change lands and the proof passes, enable **Automatically delete head branches** in both repositories.
   Confirm `gh api repos/<owner>/<repo> --jq .delete_branch_on_merge` returns `true` for each. In core, run
   `gh variable set OGM_STACKED_PR_CI -R <owner>/<repo> --body 1`, then rerun any waiting stacked PRs. List any
   existing stacks and apply the migration steps below where needed.

The branch-consumer audit covered the tracked core batch and single-PR drain, the live core drain and startup sweep,
the game merge, batch, local CI and publish scripts, the core bump scripts, worker workspace preparation, and the PC
launcher. Those paths use main, PR refs, the current worker head, or a recorded merge SHA. Open Games' automatic core
bump also resolves merged PR metadata by its old head name. Verify that lookup on the first bump after cutover.

## Two-PR proof

Use a trusted checkout of the approved test repository for the batch runner. Set `CORE_BATCH_REPO` to that repository,
`CORE_BATCH_STATE_DIR` to a fresh scratch directory, and verify `CORE_BATCH_REMOTE` resolves to the same test repository
before running the proof. Use the test repository's ruleset and queue.

Create a bottom PR to main and a top PR to the bottom branch. Link each PR to its test ticket per the runner's
existing rules. Record the top PR's head SHA and its successful
`required` run with the bottom branch as the base. Merge the bottom through the intended merge writer. Verify that
the bottom branch is deleted and the top retargets to main. Wait for the Executor to publish the refreshed head.
Record the new SHA and the `synchronize` run whose event base is main. If using the core batch runner, record the
successful synthetic batch `required` check as well. Confirm the top PR merges.
If the branch remains after an indirect merge, exercise the existing-stack migration below and record that outcome
before rolling out that merge path.

## Existing stacks

Enabling automatic deletion applies to future merges. List open PRs on non-main bases in both repositories and check
whether each base is still the head of an open PR. Coordinate any legacy base deletion with the Executor after the
two-PR test confirms GitHub's retargeting and CI behavior.

For a non-main base left behind by a merged PR, verify the parent belongs to the same repository, targeted main, and
has a recorded merge on main. Check that the old base still points at the merged PR's head and coordinate with the
active worker before moving the PR. Re-read the open child's head and base, then set its base with
`gh pr edit <child-pr> -R <owner>/<repo> --base main`. The base update API has no lease, so skip changed or ambiguous
PRs for Executor review. Confirm GitHub recorded the base change and that the child's head stayed the same. The
core batch pass then reconciles core stacks and pushes them for CI or leaves a rework note. For any remaining
Open Games stack, the Executor coordinates the branch update and verifies its main-base CI in Open Games.
[GitHub base change guidance](https://docs.github.com/en/pull-requests/how-tos/create-pull-requests/changing-the-base-branch-of-a-pull-request)

List rollout prerequisites that must precede merging the rollout PR under [required host steps](ship-on-green.md).
Record the live stack and worker-launch checks under `Post-deploy check:` in the PR's Local tests section.

To disable the pass, remove `CORE_BATCH_RESTACK=1`; the next timer run picks up the change. Do not remove the receipt file while
the pass is enabled: doing so can cause old retargets to be processed again.
