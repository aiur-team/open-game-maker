# Core batch on the Executor host

Run `executor/core-batch.sh` from a trusted core checkout that the Executor updates from main. The runner tests
selected PR heads in a scratch checkout and opens a synthetic PR for the hosted `required` check. It uses GitHub's
normal PR merge with a merge commit and the checked head SHA, preserving each member PR's ancestry. If main advances
before landing, the runner retires the stale batch and builds a fresh one on the new main.

## Configuration

Put the service configuration in `~/.config/ogm/env/core-batch.env` with mode `0600`. Set `CORE_BATCH_CHECKOUT` to the
absolute path of the trusted core checkout. The service account needs Node 24, Git, `gh`, the core Aiur queue client,
and write access to the core repository. Configure the checkout's `origin` to use HTTPS and use the account's GitHub
credential helper for the fresh scratch repositories. Keep GitHub write credentials and privileged host access outside
the candidate CI environment.

### Optional settings

| Variable | Value |
| --- | --- |
| `CORE_BATCH_AIUR_CLI` | Aiur executable. Defaults to `aiur-main`, which reads the ranked core build queue with `queue show --json`. |
| `CORE_BATCH_AIUR_ROOT` | Launch directory of the core Aiur instance if it differs from the trusted core checkout. |
| `CORE_BATCH_QUEUE_FILE` | Overrides the live Aiur queue with an absolute path to ordered core ticket numbers, one per line. Unlisted tickets follow priority labels. |
| `CORE_BATCH_STATE_DIR` | Absolute path for the batch lock and pending batch receipt. Use the same directory for timer runs and explicit PC requests. |
| `CORE_BATCH_MAX_SIZE` | Maximum PRs in a batch, in queue order. Set a positive integer. Defaults to `4`. |
| `CORE_BATCH_PC_HOST` | SSH alias of the approved PC runner. This enables the bundled sender. |
| `CORE_BATCH_PC_RUNNER` | Absolute path to an alternative executable that reserves a PC CI slot when available. Overrides the bundled sender. |
| `CORE_BATCH_NUC_RUNNER` | Absolute path to an alternative isolated NUC runner that uses the host's heavy gate. The default runs through `heavy-run.sh`. |
| `CORE_BATCH_PNPM_STORE` | Absolute path to a prefilled pnpm store on a runner. Defaults to `pnpm store path` from its trusted checkout. |
| `CORE_BATCH_RESTACK` | Set to `1` after the [stacked PR rollout](restack.md) to rebase already-retargeted stacks during the core batch pass. Defaults off. |

### Runner setup

Give each runner Bubblewrap with unprivileged user namespaces and put Node 24 and the pinned pnpm executable on its
runtime `PATH`. Warm Corepack, if used, with `pnpm --version` from a trusted main checkout. From a disposable checkout
at the same main commit, run `pnpm install --frozen-lockfile` to fill the store. On the NUC, run the install through
`heavy-run.sh`. The isolation wrapper mounts the cache read-only and runs `ops/executor/core-batch-ci.sh` offline.

For the bundled PC runner, install `executor/core-batch-pc-receive.sh` as `core-batch-pc-receive` on the approved SSH
account's remote `PATH`. Symlink it to the trusted PC checkout or set `CORE_BATCH_CHECKOUT` in the receiver's
environment. Set `CORE_BATCH_PC_CI_DIR` if the locks live outside `~/ogm-ci`. The receiver reserves `.batch.lock`,
`.run.lock`, and existing alternate batch locks such as `.batchb.lock` and `.batchc.lock`. Create the lock file for
each configured `BATCH_LOCK` suffix before enabling that slot. Set `CORE_BATCH_PC_HOST` on the Executor and verify
the SSH host key before enabling the service. The sender sends the pinned batch head as a Git bundle. A busy or
unavailable PC falls back to the NUC.

An optional runner receives the absolute scratch checkout path and full base SHA. It exits `0` after a pass, `1` after
a completed check fails, `2` for an infrastructure defer, or `3` for an offline dependency miss. A local cache miss
can send the exact batch to hosted `required` for full validation.

Run `executor/core-batch.sh --dry-run` with the service's queue and state configuration to check candidate discovery
and order. Use `--include-pc` on an explicit PC request. The timed invocation omits this flag. An idle batch runner
starts validation on the first eligible PR at the next timer pass, even when it is alone in the queue.

The runner skips PRs with pending [required host steps](ship-on-green.md) and checks each member's current PR body
again before landing a batch.

## Cutover

1. In the ruleset for `main`, keep the required pull request and GitHub Actions `required` check, and keep the bypass
   list empty. Allow merge commits and enable **Require branches to be up to date before merging**. The GitHub merge
   endpoint matches the head SHA, and the up-to-date rule protects the base if it advances between the final main
   check and the merge request. [GitHub ruleset settings](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository#selecting-branch-or-tag-protections)
2. On the Executor host, use the staged `.codex-staging/core-batch-cutover.md` in the research checkout for the pilot.
   Inspect `systemctl --user cat ogm-ship-on-green.service ogm-ship-on-green.timer
   ogm-automerge.service` and let any in-flight core merge finish. Stop the timer while changing its service.
3. Record whether `ogm-automerge.service` is enabled and its `FragmentPath` from `systemctl --user show`. Disable and
   stop the parallel sweep. Move a local user unit file aside, then run `systemctl --user mask ogm-automerge.service`.
   Remove the sweep from `ogm-startup.target` if the target explicitly depends on it. Pause other core merge automation
   and coordinate manual merges through the Executor so the batch service is the only writer to `main`.
4. Install [`core-batch.conf`](ogm-ship-on-green.service.d/core-batch.conf) as
   `~/.config/systemd/user/ogm-ship-on-green.service.d/core-batch.conf`. Create
   `~/.config/systemd/user/ogm-ship-on-green.timer.d/core-batch.conf` with the settings below to keep the idle dwell
   within five minutes. The empty assignment clears the original schedule. The new interval starts after each
   invocation finishes. Run `systemctl --user daemon-reload` and `systemctl --user enable --now ogm-ship-on-green.timer`.
   Check the cadence with `systemctl --user list-timers ogm-ship-on-green.timer`.

   ```ini
   [Timer]
   OnUnitActiveSec=
   OnBootSec=2min
   OnUnitInactiveSec=4min
   AccuracySec=1s
   ```
5. Apply [`core-batch-gm-skill.patch`](core-batch-gm-skill.patch) in the Executor's research checkout. Run
   `git apply --check <patch-file>` before applying it. This updates the gm skill's Host steps and the health check for
   the timer.
6. Watch `journalctl --user -u ogm-ship-on-green.service`. On the first run with multiple candidates, verify that the
   batch PR lists the selected heads in queue order, with at most `CORE_BATCH_MAX_SIZE` members. Record the pinned base
   from the batch PR body. Confirm `gh pr checks <batch-pr> --required` reports `required` passed.
7. After landing, use `gh pr view <batch-pr> --json state,headRefOid,mergeCommit` to record the checked head and the
   GitHub merge commit. Confirm `MERGED`, fetch main with `git fetch origin main`, and run
   `git merge-base --is-ancestor <merge-sha> origin/main`. Check `git show -s --format=%P <merge-sha>` reports the
   pinned base and checked head as its two parents, in that order. Compare the two output lines from
   `git rev-parse '<merge-sha>^{tree}' '<checked-head>^{tree}'` to verify GitHub landed the tested tree.
8. For each member, run `gh pr view <member-pr> --json state,headRefOid` and confirm `MERGED` at the recorded member
   head. With the Aiur observer running, check the linked ticket's activity for `ticket.<ticket-number>.pr.merged` and
   confirm the ticket wakes automatically.
   On a red run, confirm that an isolated failure receives the failing head and CI details. Each invocation ends with
   `exit=<n> core-batch <id>`.
9. With the lander idle and a single eligible PR, record when that PR is ready. Check the journal for
   `CI set [<member-pr>]` within five minutes and confirm the one-member batch still passes hosted `required` before
   landing.

## Rollback

If the pilot fails, stop `ogm-ship-on-green.timer` and its service, then close any open batch PR created by the service.
Remove the service and timer `core-batch.conf` drop-ins, reverse the research patch, reload systemd and restart the
original timer. Keep the required PR and hosted check in place. If the previous writer needs loose freshness, restore
that setting only after the batch service has stopped and its open PRs are closed. If the host needs the old sweep,
unmask it and restore its unit file, startup dependency and prior enablement.
