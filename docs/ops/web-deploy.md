# Nightly public app deploy

The production user timer checks core `main` at 05:00 America/Los_Angeles, at the end of the Executor's quiet hours.
It fetches main and waits up to five minutes for the production checkout and, where present, the Executor's
`.stack-deployed` marker to match. The timer skips missed runs while the user manager
is down. It shares the public app deploy command and receipt with manual deploys. A deploy on the same Pacific
calendar day or within the previous 20 hours uses the slot. The timer also skips if the last deploy matches main,
or if post-deploy QA failed or was interrupted. A QA hold is reported to the Executor through `HS_ATTENTION`.
The marketing site has its own hourly cap.

The app receipt includes the synchronous post-deploy QA, including app routes and phone performance from the QA
review hook. The publisher queues the catalogue audit separately so it can finish asynchronously. Voice E2E
continues to run on stack releases.

## Install on the production host

1. Pull merged core `main` into the production checkout and render the units with `ops/bin/ogm-host-setup.sh`.
   Turn off any public app deploy branch in the Executor's updater and retire manual wrappers that write the
   old receipt or acquire the publish lock. Keep the updater's service and preview steps active. The nightly run
   waits up to 15 minutes for the shared publish lock. A separate lock in each checkout serializes builds that
   share its generated files. Automatic preview builds use their own checkout.
2. Seed `executor/.last-web-deploy` from the previous app deploy before enabling the timer. Write the actual
   deployment time in Unix seconds, the full commit SHA of that deploy, and `passed`, `failed` or `pending` on
   three separate lines. Check the Netlify deploy history and QA log for the time and result. Use `pending`
   when a QA verdict is unavailable. An older receipt with just Unix seconds still counts toward the cap.
3. Create `~/.config/ogm/env/web-deploy.env` with mode `0600`. Use `OGM_EXECUTOR_DIR="<absolute path>"` to name the
   Executor directory. Set `HS_ATTENTION` there if it is absent from `qa-hook.env`. The service account needs the
   same existing Netlify login, app build assets and QA setup as the manual command. If the unit's PATH cannot
   find the host's `pnpm` or `netlify`, add a full `PATH` value with their directories, Node and system tools to
   `web-deploy.env`.
4. Run `systemctl --user enable --now ogm-web-deploy-nightly.timer` and check the next run with
   `systemctl --user list-timers ogm-web-deploy-nightly.timer`.
5. After the first eligible scheduled release, check
   `journalctl --user -u ogm-web-deploy-nightly.service`, confirm the public `/ogm-build.json` matches the deployed
   commit, and inspect `executor/.last-web-deploy` for the deploy time and QA result.

For a manual app deploy, run `apps/web/tools/deploy.sh` from the production checkout. It reads the same Executor path
from `~/.config/ogm/env/web-deploy.env`, including when `OGM_ENV_DIR` points to separate app build settings.
After a confirmed upload with `pending` or `failed` QA, a manual deploy can clear the hold
after investigation and once the daily cap allows it.

An `uploading` receipt means the Netlify result is unresolved. Both paths hold until the operator checks Netlify's
deployment history. If Netlify published the app, write the actual publish time, full SHA and QA verdict in the
receipt. If Netlify confirms there was no publish, restore the receipt for the preceding deploy from its deployment
and QA logs. This preserves the cap even if the upload crossed midnight.

To suspend automatic app deploys, run
`systemctl --user disable --now ogm-web-deploy-nightly.timer`.

## Monitor Netlify bandwidth

On the release host, `ogm-netlify-bandwidth-watch.timer` checks the account's bandwidth counter and the telemetry
database hourly. The service reports the rate between distinct counter samples in GB/h and estimated credits/day.
It writes `HS_ATTENTION netlify:` when usage grows by more than 150 MB between samples and
`HS_ATTENTION netlify-automation:` when QA browser user agents opened a public app host in the past hour.

1. Render the units with `ops/bin/ogm-host-setup.sh`. Create `~/.config/ogm/env/netlify-bandwidth-watch.env` with
   mode `0600` and `OGM_NETLIFY_ACCOUNT=<account-slug>`. The service reads the release user's existing Netlify CLI
   login and `OGM_DATA_DIR` from `api.env`. If `qa-hook.env` supplies neither `HS_ATTENTION` nor `OGM_QA_ATTENTION`,
   set `HS_ATTENTION` to the Executor's attention file in `netlify-bandwidth-watch.env`.
2. Run `systemctl --user enable --now ogm-netlify-bandwidth-watch.timer` and confirm the next run with
   `systemctl --user list-timers ogm-netlify-bandwidth-watch.timer`. Read the results with
   `journalctl --user -u ogm-netlify-bandwidth-watch.service`.

To verify with live readings before enabling the timer, run the two commands from the production checkout as the
release user. Replace `<absolute-db-path>` with the path to `ogm.sqlite3` from `OGM_DATA_DIR` in `api.env`. Wait for the
next Netlify sample between commands. The second command should print the rate and no `HS_ATTENTION` lines during a
quiet interval. If it reports the same timestamp, run it again after Netlify updates the sample.
Keep the service as the sole writer of the persistent state. Use the scratch state below for manual checks.

```bash
watch_scratch=$(mktemp -d)
ops/bin/ogm-netlify-bandwidth-watch --account '<account-slug>' --db '<absolute-db-path>' \
  --state "$watch_scratch/state.json" --attention "$watch_scratch/attention"
# After the next Netlify sample:
ops/bin/ogm-netlify-bandwidth-watch --account '<account-slug>' --db '<absolute-db-path>' \
  --state "$watch_scratch/state.json" --dry-run
```
