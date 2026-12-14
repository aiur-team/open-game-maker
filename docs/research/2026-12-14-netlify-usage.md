# What is using Kevin's Netlify credits (2026-12-14)

Kevin 12-14: "what is consuming my netlify credits? it keeps getting used". This was a read-only investigation: nothing was
changed on Netlify and nothing was deployed.

## State right now

- The account `its-everdred` is on the credit-based Pro plan (`credit-pro`): 3,000 credits a month, auto top-up **off**, and
  the period runs Nov 30 to Dec 31.
- Account audit log (`GET /accounts/its-everdred/audit`):
  - 12-10 03:56Z: 75 % used (750 credits left).
  - 12-13 01:34Z: the balance ran out. Netlify granted 300 grace credits and cancelled 7 production deploys.
  - **12-14 20:33Z: the balance ran out again. Netlify logged "Sites disabled" and "Usage limit enforced".** Every site on the
    account is down until credits are added or the period resets on Dec 31 (weaver.makeopen.games, makeopen.games,
    gym.amicooked.chat, aiur.team, khala.aiur.team, health.kevinweaver.dev and the rest).
- Bandwidth this period: 109.3 GB (`/accounts/its-everdred/bandwidth`).
- **Credits kept draining with zero deploys.** The last deploy was Dec 12. The 300 grace credits lasted 43 h, about
  **7 credits an hour (~165 a day)**, so the steady drain is traffic: bandwidth and web requests.

### Where the 3,300 credits went (estimate)

These rates are Netlify's published credit-plan prices, not figures from the API: production deploy 15 credits, bandwidth
10 credits/GB, web requests 3 credits per 10k, compute 5 credits per GB-hour.

| Item | Evidence | Credits |
|---|---|---|
| Bandwidth | 109.3 GB × 10 | ~1,090 (33 %) |
| Production deploys | 63 since Nov 30: ogm2000 59, makeopen-site 2, everdred-todo 1, opengym 1 | ~945 (29 %) |
| Web requests and function compute (the remainder) | ≈ 4.2 M requests, about 3 a second | ~1,265 (38 %) |

Deploys have been on hold since 12-10 (`executor/.netlify-hold`), so from now on traffic is the whole cost.

### API endpoints tried

- **Worked:** `/accounts`, `/accounts/<id>` (plan, credits, `usages_exceeded`, grace top-up), `/accounts/<slug>/bandwidth`,
  `/accounts/<slug>/audit` (credit events), `/sites`, `/sites/<id>/deploys`, `/deploys/<id>`, `/deploys/<id>/files`,
  `/sites/<id>/functions` (`{}`), `/sites/<id>/submissions` (`[]`).
- **404:** `/accounts/<id|slug>/usage`, `/credits`, `/credit_usage`, `/usage_summary`, `/billing/usage`, `/metrics`,
  `/build_minutes`, `/builds/status`, `/requests`, `/web_requests`, `/functions/usage`, `/compute`, `/capabilities`,
  `/accounts/<slug>/bandwidth/sites`, `/sites/<id>/bandwidth`, `/sites/<id>/analytics`, `/sites/<id>/forms`,
  `/sites/<id>/traffic_rules`, `/sites/<id>/edge_functions`.
- The API has no per-site bandwidth or request breakdown. That breakdown is only in the Netlify UI (Team → Usage). The
  per-site ranking below therefore comes from our own API database and logs.

## 1. Which site: ogm2000 (weaver.makeopen.games)

- **Functions:** ogm2000 has none and no edge functions. Functions exist only on `everdred-todo` (`todos`), `khala-aiur`
  (`khala-control` plus edge functions) and `kevinweaver` (`health-ingest` plus edge functions). Those are small:
  - Khala's Matrix homeserver is `matrix.khala.aiur.team` on Railway, not Netlify, so `khala watch` traffic never touches
    Netlify.
  - There are no form submissions.
- **Requests and bandwidth:** all the volume flows through ogm2000, because its `_redirects` proxies the app's whole backend
  (section 2).

## 2. The app proxies its whole backend through Netlify

`apps/web/tools/redirects.mjs` generates the deploy's `_redirects`. The deploy summary shows "17 redirect rules". Every
backend path is a **status-200 rewrite to the NUC** (`VITE_API_ORIGIN`, the Funnel host on :8443):

```
/api/*            → <api>/api/:splat                 200
/blobs/sha256/*   → <api>/blobs/sha256/:splat        200
/auth/*           → <api>/auth/:splat                200
/new, /g/*, /game/*, /:slug/review*, /:slug/edit, /:slug/*, /:slug → <api>/api/v1/web-shell/...  200(!)
```

So every API poll, every auth check, every media byte and every game shell page is both a Netlify web request and Netlify
bandwidth. Two pieces of evidence:

- Kevin's session rows store Netlify's AWS egress IPs (52.53.x, 54.151.x, 54.241.x) as the client IP.
- The web client calls the relative path `/api/v1…` (`apps/web/src/lib/api/client.ts:37`), never the API origin directly.

What still goes direct to the NUC: game files (the iframe is on the games origin, :10000).

The marketing site's `_redirects` (`apps/site/tools/redirects.mjs`) uses 302s to the app, which is cheap. Only `/docs` is a
local 200.

### What the proxy carries (API request log, 1.40 M requests since Nov 2; the log has no timestamps)

| Path | Requests | Notes |
|---|---|---|
| `/api/v1/games/:id` | 294,578 | polled |
| `/api/v1/artifacts/authorize` | 239,841 | per media view |
| `/api/v1/me` | 112,454 | |
| `/api/v1/notifications` | 110,853 | polled |
| `/api/v1/artifacts/media` | 86,568 | **trailers and review media**, `Cache-Control: no-store` |
| `/api/v1/jobs` | 80,653 | polled |
| `/api/v1/notifications/stream` | 58,378 | |
| `/api/v1/me/executor` | 49,967 | polled every 3 s while the thread is open |
| `/blobs/sha256/*` | 42,500 | ≈ 2.2 GB in total (sizes taken from the blob store) |

The client polls a lot. These intervals come from `apps/web/src`:

- Executor thread: 3 s.
- Worker reviews, answered reviews, command review card, review play gate: 5 s.
- Commands, conversation reviews, admin review games: 15 s.
- Notifications, jobs and others: 30 s.

Each poll is one Netlify web request.

**Game trailers are the largest per-visit cost.**

- `trailer-landscape.mp4` is about 9.5 MB (RestoreBound's builds).
- It is served through `/api/v1/artifacts/media` (via Netlify) with `Cache-Control: no-store`.
- `apps/web/src/routes/games/Ambient.tsx` renders it with `preload="auto"`.

So every visit to the games screen downloads the trailers again through Netlify, on every device.

## 3. The traffic is almost all our own automation

The `client_events` table (app telemetry, one row per app open, with origin and user agent) gives app opens per day on
`https://weaver.makeopen.games`:

| Day | QA accounts (Playwright Chromium, WebKit, iPhone emulation) | Kevin's account, **Playwright iPhone UA (iOS 17.5)** | Kevin's real iPhone (iOS 18.7) |
|---|---|---|---|
| 12-03 | ~1,590 | 0 | 28 |
| 12-04 | ~1,440 | 620 | 16 |
| 12-09 | ~1,110 | 56 | 20 |
| 12-10 | ~1,150 | 450 | 25 |
| 12-11 | ~1,140 | 105 | 20 |
| 12-12 | ~1,020 | 218 | 28 |
| 12-13 | ~1,010 | 0 | 17 |
| 12-14 (to 20:33Z) | ~670 | **594** | 0 (6 on the tailnet preview) |

**About 98 % of app opens on the Netlify domain are automated.** Real people opened it about 20 times a day.

Each automated run uses a fresh browser context with no cache and no service worker, so it pulls the full first load
(section 4) through Netlify. It also polls the proxied API for the whole check, which can run up to 340 s per orientation.

The jobs behind it (all on `OGM_PUBLIC_APP_ORIGIN` / `OGM_APP_ORIGIN=https://weaver.makeopen.games`):

| Job | Schedule | Target |
|---|---|---|
| `ogm-qa-game-health.timer` (`ops/bin/ogm-qa-game-health-*`) | **every hour** | every game × role × device (iPhone and Android), with a retry |
| `ops/bin/ogm-qa-game-play` | after each publish and each web deploy | every game at 390×844 and 844×390, played twice on failure, plus the `frame-check` of every app domain and the `cards-check` (every thumbnail and logo, 5 s) |
| `executor/qa-hook-once.sh` → `ops/bin/ogm-qa-review-hook` | after each core deploy (dozens a day) | runs review-e2e, new-game-e2e, voice and voice-WebKit e2e, ticket-chat, phone-performance, catalogue, app-routes |
| `gm qa open` / `play-route` (`packages/gm-cli/src/qa-hosted.ts`) | worker and QA use | opens `/g/<id>` on `OGM_APP_ORIGIN` |

QA state files written since 12-07: game-publish 354, catalogue 118, game-play 77, phone-performance-e2e 50, review-e2e 47,
new-game-e2e 34, game-boot 28, ticket-chat 26, voice 44, app-routes 13.

**Unidentified automation under Kevin's own account:**

- 594 app opens on 12-14, about 100 an hour from 14Z to the shutdown at 20:33Z.
- Playwright iPhone user agent (iOS 17.5; Kevin's phone is on 18.7).
- It cycles four Dusk Helm builds about 290 times each.
- It creates no new session rows, so it reuses a stored cookie.
- It appeared on 12-04 (620) and 12-10 (450) as well.

It is not any of the systemd timers. A ticket is filed to find and stop it.

Other timers (`systemctl --user list-timers`):

- claude-snapshot, fleet-tick, reconcile-deploys, ship-on-green, catalog-on-ask, usage-watch, review-snapshot and
  downtime-log do not reference the Netlify domains.
- Their configs reach the API locally or over the tailnet.

### Rough cost of the automation

Per app open, a fresh context loads about 1.1 MB compressed (JS and CSS) plus up to about 2 MB of title-town bake files,
before trailers and media. It also makes roughly 50–400 proxied requests over a check.

| | Volume | Credits a day |
|---|---|---|
| Bandwidth | ~1,500 opens × ~3–5 MB ≈ 5–7 GB/day | ~50–70 |
| Requests | ~1,500 × ~150 ≈ 225 k/day | ~70 |

That is about 120–140 credits a day of the observed ~165. The rest is trailers and media, Kevin's real use, and the other
sites. This also accounts for most of the 109 GB (7.5 GB/day).

## 4. First load and caching (published deploy `6b1d5578…`, 996 files, 115.6 MB)

| File | Raw | gzip | Cache |
|---|---|---|---|
| `/assets/index-*.js` | 2.77 MB | 0.83 MB | immutable (good) |
| `/assets/index-*.css` | 0.30 MB | 0.05 MB | immutable (good) |
| `/town/models/bake/terrain.bin` | 1.41 MB | 0.76 MB, but `.bin` is likely served uncompressed | **`no-cache`** (`/town/*`), not content-hashed |
| `/town/models/bake/models.bin.gz` | 0.32 MB | | `no-cache` |
| `/town/models/bake/poster-*.webp` | 0.35 MB | | `no-cache` |
| `/art/*` (39.6 MB in the deploy) | | | **no rule**, so Netlify's default `max-age=0, must-revalidate` (a request each time) |
| `/api/v1/artifacts/media` (trailers ~9.5 MB) | | | **`no-store`** (re-downloaded on every view) |

- The service worker (`apps/web/public/sw.js`) caches `/town` and `/art` for real users, so Kevin's phone mostly avoids
  re-downloads.
- Automation gets no service worker benefit, because each run is a fresh context.
- The service worker never caches `/api/` paths, which include the trailers.
- The 11.8 MB `index-*.js.map` is deployed but only fetched by devtools.

## Fixes, ranked by savings

1. **Point all automated QA at the tailnet preview, not weaver.makeopen.games.** Covers hourly game health, game-play,
   cards-check, the review hook's e2e suites and `gm qa open`. The preview already exists (`applekid…:8444`, core 2883) and
   some runs reached it on 12-13/14. Keep one small daily public-domain `frame-check`, because it tests the real domain.
   Saves about 120–140 credits a day (most of the drain). **Ticket below.**
2. **Find and stop the automation running as Kevin's account** (Playwright iPhone on prod, ~100 opens an hour today, Dusk
   Helm builds). Up to about 40 credits a day on heavy days, and it pollutes Kevin's analytics. **Ticket below.**
3. **Serve game trailers and media off Netlify, with caching.** Point trailer and card media at the games host origin
   (already public, already serving game files direct) or another non-Netlify origin, and stop sending them through
   `/api/v1/artifacts/media`. Set `Cache-Control: public|private, max-age=31536000, immutable` on build-id paths, which never
   change. Change `preload="auto"` to `preload="metadata"` in `Ambient.tsx`, so a games-screen visit stops pulling about
   10 MB per trailer. **Ticket below.**
4. **Cut proxied polling.**
   - Pause pollers while the tab is hidden (react-query `refetchIntervalInBackground: false` everywhere, and the
     `setInterval` pollers too).
   - Raise the 3–5 s intervals, or move them onto the existing `/notifications/stream`.
   - Longer term: call the API on its own origin instead of through Netlify's `/api` 200 rewrite. This needs a same-site
     API host for cookies, for example a non-Netlify `api.` subdomain.

   **Ticket below.**
5. **Cache static app files properly.** Content-hash the town bake files and serve them `immutable` instead of `/town/*`
   `no-cache`. Add an `/art/*` cache rule. Stop uploading `*.js.map` to Netlify. These are small savings for real users but
   cost nothing. **Ticket below.**
6. **Deploys:** 59 app deploys in 12 days cost about 885 credits. `executor/.netlify-hold` and Kevin's 12-12 policy (one
   nightly deploy at most) already cover this. `auto-update.sh` still only enforces one an hour when the hold file is
   absent. No ticket: the hold is in place and is Kevin's call.

**Not ours to fix:** credits are exhausted and every site is disabled until Dec 31 or a top-up, which only Kevin can buy.
Auto top-up is off. Turning it on spends money, so it is his decision.

## Tickets

Filed on core with `priority:1`:

- core #2999: QA and health checks target the tailnet preview, not weaver.makeopen.games (fix 1)
- core #3000: find and stop the automation opening prod as Kevin's account (fix 2)
- core #3001: trailers and media off the Netlify proxy, cacheable, `preload="metadata"` (fix 3)
- core #3002: cut proxied polling (fix 4)
- core #3003: immutable caching for town bake and art files; no source maps on Netlify (fix 5)

## Follow-up 12-14 (evening): every caller moved off Netlify

Kevin 12-14: "fully adjust our flow to QA test against local builds. if we do any 'prod' check, it should be the tailnet
preview build, never netlify, and we should treat our preview as the pre-prod staging environment."

The tailnet preview (`https://applekid.tailee0e71.ts.net:8444`, unit `ogm-web-preview`) is now pre-prod staging. The
QA session works there as-is: `/api/v1/me` returns the QA user. The bytes per run below are measured on the preview,
which serves files uncompressed. Netlify sent gzip, so it moved about half as many bytes.

| Caller | How often | Bytes per run | Before | Now |
|---|---|---|---|---|
| `ogm-qa-game-health` (timer → `gm qa health-check`, every game × role × device, plus retry) | hourly | ~5–10 MB per app open, about 40–50 opens a pass | weaver | preview via `qaAppOrigin` (PR #3014); timer stopped until that is live in `~/ogm-stack` |
| `ogm-qa-game-play` (play-check per game, 2 orientations, cards-check, frame-check) | each game publish and web deploy | ~10 MB per play | weaver + every alias domain | preview only; no public-domain frame check (PR #3014) |
| `qa-hook-once.sh` → `ogm-qa-review-hook` (review, new-game, voice, voice-webkit, ticket-chat, phone-performance, app-routes, catalogue, games-cache) | each core deploy (dozens a day) | ~5–10 MB per suite | weaver | preview (PR #3014) |
| `apps/web/tools/deploy.sh` post-deploy checks (frame, game-health, review hook) | each Netlify deploy (held) | as above | weaver | preview (same scripts); deploys stay held by `executor/.netlify-hold` |
| `gm qa open/drive/room` (qa-hosted), `gm run --frame app`, `gm design parity` published capture | workers, on demand | ~5–10 MB | weaver | preview (PR #3014) |
| `ogm-qa-session` / `ogm-qa-signin` (QA cookies) | each QA run | API on 127.0.0.1 | cookie for weaver | cookie for the preview; addresses fixed (#2953) |
| `ogm-qa-catalogue-identity`, `-coming-soon`, `-rooms`, `-phone-performance` | per hook | small to ~10 MB | weaver | preview (PR #3014) |
| Review builder Play links (`<scratch>/review-all-build.py`) | each build | none (links) | weaver | preview; worker links on weaver are rewritten |
| Review builder play gate (`play_gate.py` → `playtest/playtest.cjs`, `appshot-c76.cjs`, `livecheck.cjs`) | new or 2-hour-stale links, 1–3 a build | ~9–11 MB first run, ~5 MB repeat | weaver | preview; cached Chromium profile per account, Netlify hosts blocked at DNS, hosts logged to `~/.local/state/ogm/qa/hosts.log` |
| `gm publish` "play" line | each publish | none | weaver | preview link (PR #3014) |
| Automation on Kevin's account (Playwright iPhone, Dusk Helm, about every 35 s) | 14:00–20:33Z today | ~3–5 MB per open | weaver | not found yet; none since 20:33Z (core #3000, worker on it) |
| `auto-update.sh` web deploy, `apps/site/tools/deploy.sh` | held / by hand | deploy | Netlify | held (`.netlify-hold`) |
| App runtime API base (`/api` relative) | every app request | – | Netlify 200-proxy on weaver | the preview proxies to the local API; Netlify path cut by #3001/#3002 |
| Card media and trailers, games host links | each view | ~9.5 MB per trailer | `/api/v1/artifacts/media` via Netlify | #3001 (queued); the games host (:10000) never went through Netlify |
| `ogm-qa-health-sessions` | renewals | API on 127.0.0.1 | uses the weaver host only in the fixed addresses | unchanged (no traffic) |
| GitHub workflows (core, open-games) | CI | – | none reference Netlify hosts | – |
| Scratch one-offs (`cNNwatch.sh`, `prodcap.cjs`, `recap.cjs`, `trailer-check.cjs`, `gen-rounds.py`, `style-probe*.sh`; open-games `games/blobs/review/1389/prod/shell.mjs`) | not scheduled | – | weaver | left as they are; nothing runs them |
