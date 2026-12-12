# Core batch on the Executor host

Install after #2874 reaches main. Run `executor/core-batch.sh` from a trusted core checkout that the Executor updates
from main. The runner uses a scratch checkout to test selected PR heads.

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
| `CORE_BATCH_PC_HOST` | SSH alias of the approved PC runner. This enables the bundled sender. |
| `CORE_BATCH_PC_RUNNER` | Absolute path to an alternative executable that reserves a PC CI slot when available. Overrides the bundled sender. |
| `CORE_BATCH_NUC_RUNNER` | Absolute path to an alternative isolated NUC runner that uses the host's heavy gate. The default runs through `heavy-run.sh`. |
| `CORE_BATCH_PNPM_STORE` | Absolute path to a prefilled pnpm store on a runner. Defaults to `pnpm store path` from its trusted checkout. |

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

Run `executor/core-batch.sh --dry-run` with the service's queue and state configuration to check the candidate list and
order. This exercises GitHub discovery. Check CI and protected branch updates on the real batch in step 5. Use
`--include-pc` on an explicit PC request. The timed invocation omits this flag.

## Cutover

1. On the Executor host, inspect `systemctl --user cat ogm-ship-on-green.service ogm-ship-on-green.timer
   ogm-automerge.service` and let any in-flight core merge finish. Stop the timer while changing its service.
2. Record whether `ogm-automerge.service` is enabled and its `FragmentPath` from `systemctl --user show`. Disable and
   stop the parallel sweep. Move a local user unit file aside, then run `systemctl --user mask ogm-automerge.service`.
   Remove the sweep from `ogm-startup.target` if the target explicitly depends on it.
3. Install [`core-batch.conf`](ogm-ship-on-green.service.d/core-batch.conf) as
   `~/.config/systemd/user/ogm-ship-on-green.service.d/core-batch.conf`. Run `systemctl --user daemon-reload` and
   `systemctl --user enable --now ogm-ship-on-green.timer`.
4. Apply [`core-batch-gm-skill.patch`](core-batch-gm-skill.patch) in the Executor's research checkout. Run
   `git apply --check <patch-file>` before applying it. This updates the gm skill's Host steps and the health check for
   the timer.
5. Watch `journalctl --user -u ogm-ship-on-green.service`. On the first run with multiple candidates, verify that the
   batch PR lists their heads in queue order and `gh pr checks <batch-pr> --required` shows `required` passed. Compare
   `gh pr view <batch-pr> --json headRefOid` with `git ls-remote origin refs/heads/main` immediately after landing to
   verify GitHub accepted the fast-forward of protected `main` to that head. Run `gh pr view <member-pr> --json state`
   for each original PR and confirm `MERGED`. On a red run, confirm that an isolated failure receives the failing head
   and CI details. Each invocation ends with `exit=<n> core-batch <id>`.

## Rollback

If GitHub refuses the protected branch update, keep the repository rules in place and roll back the timer. Stop
`ogm-ship-on-green.timer` and its service, then close any open batch PR created by the service. Remove the installed
`core-batch.conf` drop-in, reverse the research patch, reload systemd and restart the original timer. If the host needs
the old sweep, unmask it and restore its unit file, startup dependency and prior enablement.
