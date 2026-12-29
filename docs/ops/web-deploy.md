# Public app deploy

The app moves from Netlify to Cloudflare Workers (#3644). Until Kevin says go, the app's address is still Netlify's and
the nightly deploy below keeps running. The marketing site stays on Netlify.

## Cloudflare Workers

`services/app-worker` is the Worker `ogm-app`. It holds the `apps/web` build as static files and forwards `/api/*` and
`/auth/*` on the app's own host to one API origin, so sessions, Google, emailed codes and passkeys keep working. It lives
beside the games Worker (`services/games-cdn`) and outside `apps/web`, so wrangler stays out of the app's packages.

| Request | Answer |
| --- | --- |
| a file of the build | the file, with the rules in `apps/web/public/_headers`; free, the Worker does not run |
| `/api/*`, `/auth/*` | the API's answer, streamed and never cached |
| game bytes, media, `/blobs/sha256/*` | 404: they come from the asset origin (#3305) |
| a missing file in `/assets/` or `/town-bake/` | 404, never cached: an old tab must not get a page where it expects code |
| `/g/<id>`, `/g/<id>/play`, `/play/<ref>`, `/<slug>/build/<code>`, `/join/<code>`, `/<slug>/join/<code>`, `/s/<code>`, `/welcome?invite=<code>` | the app page with the game's Open Graph title and 1200×630 thumbnail rewritten at the edge when allowed |
| anything else | the app page |

For game, room and invitation links, the Worker asks the API's `/api/v1/link-preview/*` endpoints for the game's name
and its 1200×630 picture (the thumbnail with the game's logo on it), caches the answer for five minutes under separate
keys for bare links and hashed codes, and rewrites the page's `<title>` and meta tags with `HTMLRewriter` (never adding
a video tag). Private, delisted, test and non-released games answer with the app's own page unless the link carries a
valid open invitation or room code, which is sent in a header so it never enters logs and is checked without consuming
it. If the API fails or takes more than one second, the Worker returns the untouched app page.

The Worker replaces every address, host and scheme header a client sends with the real ones. The API reads the player's
address from `x-nf-client-connection-ip`, the name Netlify uses, so both hosts work during the move.

### Set up once

Kevin, in the Cloudflare dashboard:

1. Open **Workers & Pages** once and accept a `workers.dev` name. Each version gets its test address under it.
2. Create an **account API token** named `ogm-app-deploy` with two policies: entire account, **Workers Scripts: Edit**;
   and the domain `makeopen.games`, **Workers Routes: Edit**. The deploy uses the first one only.
3. In `makeopen.games`: the Universal certificate is **Active**, **Always Use HTTPS** is on, **Web Analytics** is off
   (on the free plan Cloudflare adds its script to the pages by itself), and **Bot fight mode** is off.

The release host:

1. Save the token as `~/.config/ogm/cloudflare/workers.token` with mode `0600`.
2. Set `OGM_CLOUDFLARE_ACCOUNT_ID` in `web.env`. `OGM_PUBLIC_APP_ORIGIN`, `OGM_API_PROXY_ORIGIN` and `VITE_ASSET_ORIGIN`
   are the names the Netlify deploy uses. `OGM_API_PROXY_ORIGIN` decides which API the app talks to. Without
   `VITE_PRIVATE_GAME_CONVERSATION=1` the deploy stops ([game chat](ingress.md#private-game-chat)). Leave
   `VITE_GAMES_CDN_ORIGIN` empty until the games Worker holds every live game ([asset CDN](asset-cdn.md)).
3. Put a QA session that is valid on that API in `railway-qa.env` (`OGM_QA_SESSION_COOKIE_NAME`,
   `OGM_QA_SESSION_COOKIE`).

### Deploy

```bash
ops/bin/ogm-app-deploy <sha> --dry-run   # needs no account
ops/bin/ogm-app-deploy <sha>
ops/bin/ogm-app-deploy rollback
```

- It refuses a commit that is not on `main`, whose preview has no green MVP report, or that is newer than the API on
  Railway.
- It builds the commit in its own checkout and opens its start page there until the castle town reports ready, as the
  Netlify deploy does ([the wait](self-host.md)). If it never does, nothing is uploaded.
- It uploads the build as a version nobody gets yet, and checks that version on its own address: the commit, the sign-in
  page and the games list. A red check changes nothing for players.
- Then every player gets the version. Once the app's address is on the Worker, the command also waits until that address
  shows the new commit, and goes back by itself if it does not.
- `rollback` goes back to the version that the live one replaced. Running it twice does not go back further. For an older
  version, use the dashboard: Workers & Pages > `ogm-app` > Deployments.
- A run that stopped anywhere can be repeated. What is live is read from Cloudflare each time.
- The dry run builds the commit, bundles the Worker and runs the same check in the local Workers runtime, against the
  real API.

The checks that the Netlify deploy ran on the live app (`ogm-qa-game-play --frames-only`, `ogm-qa-game-health`,
`ogm-qa-review-hook`) read `OGM_PUBLIC_APP_ORIGIN` and work on either host. Run them after a release.

### Switch the domain

Only after Kevin's go, and with the certificate Active.

1. Add the route `weaver.makeopen.games/*` to `ogm-app`: Workers & Pages > `ogm-app` > Settings > Domains & Routes, or

   ```bash
   printf 'header = "Authorization: Bearer %s"\n' "$(< ~/.config/ogm/cloudflare/workers.token)" |
     curl -sS -K - -H 'Content-Type: application/json' \
       --data '{"pattern":"weaver.makeopen.games/*","script":"ogm-app"}' \
       "https://api.cloudflare.com/client/v4/zones/<zone id>/workers/routes"
   ```

   It has no effect while the record is DNS only.
2. Stop the nightly deploy, so that Netlify keeps the version to go back to:
   `systemctl --user disable --now ogm-web-deploy-nightly.timer`.
3. Turn the proxy on for the existing record, with `ogm-dns plan` and then `ogm-dns apply --confirm`. The target stays
   Netlify, so going back is the same change with `"proxied": false, "ttl": 300`.

   ```json
   {"zone": "makeopen.games", "changes": [{"action": "set", "type": "CNAME", "name": "weaver",
     "content": "ogm2000.netlify.app", "proxied": true, "ttl": 1}]}
   ```

4. Check within about five minutes: `curl -sSI https://weaver.makeopen.games/ogm-build.json` says `server: cloudflare`,
   and the body names the new commit. Sign in with an emailed code, an emailed link and a passkey, open a game, and reload.
   `http://` must redirect to `https://`.
5. [Walk the app](#walk-the-app-after-a-switch).

To go back, turn the proxy off again. Players are on Netlify's last version within about five minutes. That version keeps
talking to the API it was built for: if the API moved in the meantime, it shows the old data. So move the app and the
API on different days, or deploy Netlify once more with the new `OGM_API_PROXY_ORIGIN` before relying on it.

### Walk the app after a switch

`apps/web/tools/walk-app.mjs` opens every screen as one person and lists what goes wrong: a route the server doesn't
have, a server error, a request without an answer, a missing file of the app, a web page where a file or data belongs, a
crash. Run it by hand after the app or the API moved, once for each person. It is not for a timer (#2999). It doesn't
open the screen of one thing, such as a task, a message or an invitation.

**It only reads.** The browser's one way out is a gate inside the script (`read-only-gate.mjs`). The gate sends on GET
and HEAD, answers everything else itself, and lists it under `kept back`. So a walk as an owner or an admin can't change
a game, a setting or a save. It also means that the walk doesn't cover what takes a click or a write: chat, voice, New
Game, saving, and starting a game. Try those by hand; `ogm-railway-deploy check` plays a game.

**Production,** as a visitor and as the QA maker. A session of the home server is not valid there. The second block makes
one in production's API container, the way `ogm-railway-deploy check` does; that is the one step that writes: the QA
maker's account and game, if they are missing, and a session for 24 hours.

```bash
env_dir=~/.config/ogm/env out=~/walk-$(date +%F) game=<slug of a public game>
value() { sed -n "s/^$2=//p" "$env_dir/$1" | tr -d '"'; }
app=$(value web.env OGM_PUBLIC_APP_ORIGIN) api=$(value railway.env OGM_RAILWAY_API_ORIGIN)
mkdir -p -m 700 "$out"

(umask 077; source ops/railway/remote.sh
api_run 'cd /app/services/api && exec setpriv --reuid=node --regid=node --init-groups node --input-type=module -' \
  < ops/railway/smoke-seed.mjs | node -e '
    const { cookie } = JSON.parse(fs.readFileSync(0, "utf8")), at = cookie.indexOf("=");
    console.log(`OGM_QA_SESSION_COOKIE_NAME=${cookie.slice(0, at)}\nOGM_QA_SESSION_COOKIE=${cookie.slice(at + 1)}`)
  ' > "$out/maker.env")

node apps/web/tools/walk-app.mjs $app --compare $api --out $out/visitor --game $game
node apps/web/tools/walk-app.mjs $app --compare $api --out $out/maker --game $game --session $out/maker.env
```

- **The visitor** ends at sign-in on every screen but the first. Expect `0 went wrong`, `0 differ` and exit code 0.
- **The maker** gets a `404 not_found` for each request that
  [only the home server answers](which-server-answers.md#only-the-home-server-answers), so the exit code is 1. Expect
  `0 differ`, and no other kind of line.

**The home server,** through the private preview, as four people. Everything is served there: expect `0 went wrong`.

| Person | Session file in `~/.config/ogm/env/` | Written by |
| --- | --- | --- |
| signed-out visitor | none | |
| player | `qa-health-player.env` | `ops/bin/ogm-qa-health-sessions` |
| owner: the QA maker, with a private game of its own | `qa.env` | `ops/bin/ogm-qa-session` |
| admin | `qa-health-admin.env` | `ops/bin/ogm-qa-health-sessions` |

```bash
ops/bin/ogm-qa-session && ops/bin/ogm-qa-health-sessions
app=$(ops/bin/ogm-qa-origin) api=http://127.0.0.1:$(value api.env OGM_PUBLIC_API_PORT) own=$(value qa.env OGM_QA_GAME_ID)

node apps/web/tools/walk-app.mjs $app --compare $api --out $out/home-visitor --game $game
node apps/web/tools/walk-app.mjs $app --compare $api --out $out/home-player --game $game --session $env_dir/qa-health-player.env
node apps/web/tools/walk-app.mjs $app --compare $api --out $out/home-owner --game $own --session $env_dir/qa.env
node apps/web/tools/walk-app.mjs $app --compare $api --out $out/home-admin --game $game --session $env_dir/qa-health-admin.env
```

Each walk takes about four minutes. The first line names the person: `signed out`, `player`, `creator`, or
`creator, admin`. In the pictures a game doesn't start and the editor says "Try again", because that takes a POST. On the
admin screens the test admin gets "Sign in again", because its session doesn't count as a fresh sign-in (#2953). A build
with public assets only also lacks `/art/music/underground.mp3` and `/art/music/camelot.mp3`; the app plays other songs.

`differ` compares each GET request with the answer at the API's own address. With `0 differ` the app's server passes
everything on to that API, so a line under a screen comes from the API itself. A request that differs, a missing file of
the app and a web page instead of data are the app's fault: go back, or fix that first.

What the script prints names no person, host or session, so it can go into a ticket. The folder is different: it holds
pictures of private screens and the maker's session. Keep it on the host, and delete it when you are done.

### After the switch has held

1. `www` still points at the app's Netlify site, which redirects it. Give it a proxied record and a Cloudflare redirect
   rule to the app.
2. Replace the `weaver` record and the route with a **custom domain** on `ogm-app`. A record that still names a deleted
   Netlify site is a name somebody else can claim.
3. Remove the app's Netlify site, its half of `apps/web/tools/deploy.sh` with `deploy-state.sh` and `redirects.mjs`, the
   nightly timer and the bandwidth watch, and close #2986.

### Limits of the free plan

Cloudflare counts 100,000 Worker requests a day for the whole account, from 4pm to 4pm Pacific (midnight UTC). Files of
the build are free and don't count. Past the limit, `/api` and `/auth` stop until the next day, so nobody can sign in.

| One player | Requests | Limit reached at about |
| --- | --- | --- |
| signs in, opens the list, starts a game | 80 | |
| each minute in a game: save heartbeats and polling | 16 | |
| an evening: the above with half an hour of play | 600 | 170 players a day |
| the same, with a first visit to Blobs through the games Worker | 1,100 | 90 players a day |

Measured on 2026-12-21 with a maker's account in the browser test system; a player who can't edit the game sends fewer.

- Kevin expects 3 to 10 players a day, so the free plan stays (#3308). Anybody with a script can still use up a day. The
  hourly storage report warns from 70,000 requests on ([asset CDN](asset-cdn.md#storage-report-and-budget-alert)).
- A request to the app's host can carry at most 100 MB.
- Static files ignore `Range`, which Safari needs to play audio or video from a URL. The app reads its own sounds whole,
  and videos come from the asset origin. Do not put a file for `<audio>` or `<video>` in `apps/web/public`.
- 20,000 files a version and 25 MiB a file. wrangler refuses more.

## Nightly deploy to Netlify (until the switch)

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

### Install on the production host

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

### Monitor Netlify bandwidth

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
