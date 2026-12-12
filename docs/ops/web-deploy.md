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
   old receipt or acquire the publish lock. Keep the updater's service and preview steps active. For previews
   staged from the production checkout, set `OGM_WEB_DEPLOY_LOCK` in the preview build's environment to the
   absolute path `$OGM_EXECUTOR_DIR/.web-deploy.lock`. This keeps preview staging and public builds from writing
   to the same checkout at the same time. The nightly run waits up to 15 minutes for the shared lock.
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
