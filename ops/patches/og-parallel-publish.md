# Two concurrent game publishes

This host patch allows two different games to publish at once. A per-game lock
serializes duplicate publishes, while two host-wide slot locks bound total
concurrency. The existing checkout lock remains in place. The merge and batch
scripts wait for every publish before their review and completion steps.
Each publish enters a transient scope in `ogm-heavy.slice` before taking a slot; the shared slice limits apply to both publishes and other heavy jobs. A failure to create the scope fails the publish.

Install only after this change merges, with all publish launchers stopped and
all existing `og-publish.sh` processes, including queued processes, finished.
Old publishers do not take the new per-game lock; mixing old and new processes
can publish the same game concurrently. Ensure the host-steps and automerge
units cannot launch another publisher during installation. Preserve their
existing slice and memory/CPU settings.

From a copy of the executor directory, apply `og-parallel-publish.patch` with
`patch --batch --fuzz=0 -p0`, copy `og-publish-slots.sh` and
`og-publish-parallel.sh` and `og-publish-scope.sh` beside the scripts, and run `for file in og-publish.sh og-merge.sh og-batch.sh og-publish-slots.sh og-publish-parallel.sh og-publish-scope.sh; do bash -n "$file" || exit; done` from the copy. Install only if the patch applies cleanly to the current scripts. Stage
the files beside their destinations and rename them into place before
restarting the stopped launchers. Do not remove lock files while processes may
still hold them.

After installation, observe a bump affecting at least three games. Verify that each publish has a scope in `ogm-heavy.slice`, that
no more than two publishes run at once, that the same game never runs twice at
once, and that each publish reports its result before the batch finishes. Run
`scripts/meta/core-bump-metrics.py` for the bump and record start-to-last-publish.
