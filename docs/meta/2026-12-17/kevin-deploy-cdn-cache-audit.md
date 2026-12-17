# Deploy, Netlify bandwidth, preview, CDN and device caching: audit (2026-12-17, ~14:10Z)

Kevin asked: did the deploy work? are we still leaking Netlify tokens? does the preview follow main and load assets?
where did the asset CDN land? does a device keep assets per version, so a repeat visit doesn't download them again?

Everything below was checked read-only. Nothing was deployed and no service, config or code was changed. The browser
checks ran only against the tailnet preview, signed in as the QA maker. On the live domain we only fetched public
static files (`/ogm-build.json`, `/`, the hashed JS bundle and the poster image).

## Answers

| # | Question | Answer | Open ticket / proposed fix |
|---|---|---|---|
| 1 | Did the 05:30 PT deploy work? | **No.** Preflight failed at 13:30:01Z and nothing was uploaded. The live app still runs the Dec 14 build. | Kevin's card: choose the API host. Then set `OGM_PUBLIC_API_ORIGIN` and redeploy. Nightly install is #2986. |
| 2 | Still leaking Netlify credits? | **A trickle, about 1.4 credits/day.** The live app (Dec 14 build) still sends every API call, game file, blob and sign-in through Netlify's proxy. Main has fixed this, but the fix isn't deployed. | The same deploy fixes it. Also install the bandwidth watch timer (#3074 is merged, but no timer runs on the host). |
| 3a | Does the preview follow main? | **Yes, but with up to about 40 min of lag.** Each updater pass queues a preview build of the SHA the services run. The lag you saw (bb05e19ce) was a build still in flight. It finished at 05:58:43 PT on 7424e94cb. | Optional: build on every push instead of a 30-min poll. |
| 3b | Does the preview load assets? | **Mostly.** Home, the title town and the Blobs title screen load with 0 failed requests. The catalogue page sits on "Loading assets…" for 30–50 s. The poster image in `index.html` falls back to HTML on every main build. | #3045 (catalogue browse 30–100 s). The poster path bug is new: proposed fix below. |
| 4 | Asset CDN for cheap bandwidth? | **Not decided.** Research recommends Cloudflare (Workers + Tunnel + R2, about $5/month). Kevin hasn't accepted it and no build ticket exists. Netlify is now meant to serve only the static app. | Needs Kevin's decision (account, DNS move, spend). Then file the build order from the 12-14 spike. |
| 5 | Per-version caching on the device; is a repeat visit free? | **App: yes. Game files: no.** Measured: a second home visit moved 0 bytes over the network, but a second Blobs load downloaded 6.32 of 6.66 MB again, because every game file is sent `no-store`. Nobody had measured this before, and the existing check passes even when files download again. | #3009 (download game assets once per device; queued, priority 1). Also make `gm qa games-cache` fail when files download again. |

## 1. The 05:30 PT Netlify deploy

- Log `~/.local/state/ogm/scratch/netlify-deploy-20261217.log`:
  - `13:30:00Z netlify-deploy start`, stack at `bb05e19ce`;
  - `deploy: VITE_API_ORIGIN differs from OGM_PUBLIC_API_ORIGIN in api.env`;
  - `13:30:01Z exit=1`.
- The check is `apps/web/tools/games-origin.mjs:58-59`, added in c79745442 (#3091, which closed #3062). The host's
  `api.env` has no `OGM_PUBLIC_API_ORIGIN` line at all, and `web.env` points `VITE_API_ORIGIN` at the API's Funnel address.
  The preflight did its job. It refused a build whose API origin the API doesn't know.
- Netlify API (`listSiteDeploys`): the app site's newest deploy is **2026-12-14 22:54Z**. There is none since then, and none today.
  The live `/ogm-build.json` says `bf7a60378`. Main is `d47c47db1`.
- To unblock it, Kevin picks the API host on his card. A Funnel address works, but it is cross-site, so Safari may drop
  the session cookie. A same-site host such as `api.makeopen.games` avoids that. Then set `OGM_PUBLIC_API_ORIGIN` to the
  same value as `VITE_API_ORIGIN` and run the deploy once. #2986 (install the nightly deploy, hold:executor-host-step) is
  still open, and no nightly timer is installed. Today's run was the one-off job
  `~/.local/state/ogm/jobs/netlify-deploy-once.sh`.

## 2. Netlify usage this week

**Deploys** (Netlify API, since Dec 10):

| Site | Deploys |
|---|---|
| App (weaver.makeopen.games) | 7 deploys from Dec 10 to Dec 14 22:54Z, then **none**. |
| Marketing site (makeopen.games) | 2 deploys, both Dec 12, then none. |
| aiur-cli (aiur.team) | 3: Dec 16 09:26Z and 09:27Z (new homepage + redirects), and **Dec 17 00:26Z**. These are the only deploys anywhere today. |
| khala-aiur | 2, both Dec 15. |

**Bandwidth.** Account counter `GET /accounts/<team>/bandwidth`. Netlify gives no per-site or per-day figure: the
per-site, usage and credits endpoints return 404.

| Reading | Bytes | Rate |
|---|---|---|
| 12-14 ~20:33Z (12-14 doc) | ~109.3 GB | QA automation on prod, up to ~7 GB/day |
| 12-15 04:16Z (12-15 doc) | 111.371 GB | QA moved to the preview at 03:03Z |
| **12-17 13:58Z (now)** | **111.538 GB** | **+166 MB in 57.7 h ≈ 2.9 MB/h ≈ 70 MB/day ≈ 1.4 credits/day** at 20 credits/GB |

- Account status: `usages_exceeded: []` and `lifecycle_state: active`. A grace top-up was granted on 12-13. Auto top-up is off.
- **Is the live app still proxying through Netlify? Yes.**
  - The live bundle `/assets/index-Y38YdeOB.js` has no direct API origin: 0 matches for the Funnel API host. It calls
    relative `/api/v1/...` paths.
  - The Dec 14 build's `redirects.mjs` (at 6fc4ae45f) proxies all of these to the home API with status 200:
    `/api/*`, `/blobs/sha256/*`, `/auth/*`, `/new`, `/g/*`, `/game/*`, `/:slug/*` and `/:slug/review*`.
  - So every API call, game file, blob and web-shell page a real player loads is billed as Netlify bandwidth.
  - Main's `redirects.mjs` keeps only the alias 301s and the SPA fallback. It reaches Netlify with the next successful deploy.
  - The marketing site's `/api/*` rule is a `302!` redirect, not a proxy, so it carries no bytes.
- Remaining burn: today it is small (players plus idle tabs polling). It grows with every real play until the deploy lands.
  A Blobs load is about 6.7 MB, so roughly 0.13 credits a play.
- Alarm gap: `ogm-netlify-bandwidth-watch` (#3074, closed #3063) is merged and in `~/ogm-stack/ops/bin`. But
  **no timer or unit for it is installed** (`systemctl --user list-timers` shows none, and nothing under
  `~/.config/systemd/user` mentions it). The setup steps are in `docs/ops/web-deploy.md:52-62`. Proposed fix: run those
  host steps, which are an Executor host step.

## 3. The preview

**Freshness.** `executor/auto-update.sh` runs in preview-only mode: the drop-in `zz-preview-only.conf` sets
`OGM_PREVIEW_ONLY=1`. Each pass does the following:

1. Polls main every 30 min.
2. Rebuilds and restarts the services.
3. Records the SHA.
4. Calls `update_web_preview`. That runs `ogm-web-preview queue`, which starts a transient `ogm-web-preview-build` unit in
   the heavy slice.

Evidence:
- `journalctl --user -u ogm-web-preview-build` shows one build per services rollout today, from 0b74b3067 (12-16 20:35 PT)
  through 7424e94cb (05:53:22 PT). Each takes about 5 min; the 7424e94cb tree was finished at 05:58:43 PT.
- `/ogm-build.json` on the preview now says `7424e94cb`.
- The "silent 11:39–13:46Z" window was not a stall. First-parent main sat on bb05e19ce from 11:25Z until daf0ea607 at
  13:36Z, and the loop logs nothing when main hasn't moved.
- `d47c47db1` (13:56Z) was not yet picked up at 14:11Z. Its pass is due about 30 min after 13:53Z.

Worst case from a merge to the new preview is about 30 min poll + stack build + 5 min preview build. Builds do not
pile up: a new SHA is queued only when no build is running, and the next pass catches up. Possible improvement, not
needed: trigger on the push instead of polling.

**Does it load assets?** Headless Chromium against the preview, signed in as the QA maker, waiting 20–30 s per page.

| Page | Requests | Failed | Notes |
|---|---|---|---|
| Home `/` | 105 | 0 | The title town renders (screenshot checked). |
| Catalogue `/catalogue` → `/all/catalogue` | 34 | 1 (`403 /api/v1/me/executor/thread`, expected for a non-admin) | **Shows "Loading assets…" after 30 s.** The pending request is `POST /api/catalog/browser`. Timed by hand: **50.6 s** (root) and **30.0 s** (sprites). Thumbnails index: 200, 1.1 MB. 6 sampled thumbnails: all 200 webp. Open: **#3045** "Catalogue browser takes 100 s to answer on the preview" (queued, priority 1). |
| Blobs `/g/<blobs>` | 292 | 15 | Title screen renders. The failures are `net::ERR_ABORTED` on `/api/v1/artifacts/bytes/...` duplicates the broker cancels, plus the expected 403. |
| RestoreBound `/g/<restorebound>` | 58 | 30 | `403 /api/v1/games/<id>`. The QA account has no play invite for this private game, which is expected. Kevin's account was not tested. |

**New defect: broken poster path.**
- `apps/web/index.html:32,39,76-77` preloads and shows `/town/models/bake/poster-*.webp`.
- Since #3003 (PR #3008, 12-14), `tools/town.sh` moves the bake files to `/town-bake/<hash>/`. On the preview that URL
  returns the SPA's HTML (`content-type: text/html`, `no-store`), so the first-paint poster is missing until the JS town
  loads.
- Live still has the old path (200 image/webp) only because it predates #3003. The next Netlify deploy would ship the
  same break.
- No ticket found. Proposed fix: have the Vite build rewrite those four `index.html` references with the same
  `__TOWN_BAKE__` hash it already injects into the JS (`apps/web/vite.config.ts:32-40,104`), and add a deploy check that
  every `index.html` `src`/`href` exists in the payload.

## 4. Asset CDN

- **Decided so far:**
  - #2520 (closed, 12-11), Kevin: "open to caching resolution optimized screenshots of assets in something like AWS or
    cloudflare." PR #2533 shipped small cached WebP previews and a paged catalogue. `docs/research/2026-12-11-catalogue-cdn.md`
    recommends keeping the free local thumbnail cache first.
  - 12-14, Kevin: "treat the NUC as the coldstorage and a fallback for serving assets, but ideally we optimize heavily
    with external cache."
  - The spike `docs/research/2026-12-14-cdn-caching/README.md` (research branch) recommends **Cloudflare**: Workers for
    the static app, a Tunnel to the home host, and R2 as an edge copy of content-hashed game assets and trailers. Cost is
    about $5/month. Bunny is second, and AWS is costed too.
- **Not decided:** we found no record that Kevin accepted the spike, and **no build ticket exists** (searches for CDN,
  Cloudflare, R2, Bunny, Workers and Tunnel return nothing open).
- **Shipped instead (bandwidth off Netlify, not a CDN):**
  - #3091/#3062: the API is on its own origin, in code only; not yet deployed.
  - #3075/#3001: trailers and media come direct from the games host.
  - #3008/#3003: immutable `/assets/` and `/town-bake/`, and no source maps uploaded.
  - #3014: QA runs on the preview.
  - Game builds and blobs are still served from the home host through Tailscale Funnel. No CDN sits in front of them.
- **Blocked on Kevin** (spike §6):
  - a Cloudflare account;
  - moving makeopen.games DNS off Namecheap;
  - about $5/month plus a games domain;
  - whether paid-pack bytes may sit in R2.
- Technical caveat: every asset response today is `private`, so a shared CDN can't cache it as-is. Don't use a
  cache-everything rule.

## 5. Per-version caching on the device

**What exists on main:**
- `apps/web/public/sw.js`. Cache `ogm-<build>` is replaced on each deploy. Cache `ogm-assets` survives deploys and holds
  `/town/models/`, `/art/` and the content-addressed `/town-bake/<hash>/`. The service worker never touches `/api/`,
  `/auth/` or `/blobs/`.
- `_headers`: `/assets/*` and `/town-bake/*` are `immutable` for 1 year; `/art/*` is 1 day + SWR; `/town/*` and `sw.js` are
  `no-cache`. The preview server applies them: we saw the same headers there.
- Blobs: `/blobs/sha256/*` is `private, max-age=31536000, immutable` (`services/api/src/blobs/routes.ts:24`).
- Catalogue thumbnails: content-hashed URLs, but sent `private, max-age=0, must-revalidate, immutable` with an ETag.
  The browser revalidates them every time: small 304s, not free.
- **Game files**:
  - `/api/v1/artifacts/bytes|live-bytes/<game>/<build>/...` answers **`Cache-Control: no-store`**
    (`services/api/src/artifacts/artifact-bytes.ts:118`).
  - The frame broker fetches them with `cache: 'no-store'` (`packages/host/src/asset-broker.ts:311,328`).
  - The frame-bootstrap HTML (1.2 MB) is `no-store` too.
  - The games host's own `_a/<sha256>` files are immutable, but the frame no longer loads through them.

**Measured on the preview today** (one browser context, second visit opened in a new tab after the first; CDP
`encodedDataLength`, excluding disk, memory and service-worker cache hits):

| Page | Visit 1 over the network | Visit 2 over the network | Visit 2 cache hits |
|---|---|---|---|
| Home (app + title town) | 9.10 MB | **0.00 MB** | 51 cache + 53 SW |
| Blobs (game boot to title) | 6.66 MB | **6.32 MB (95 % again)** | 12 |

On visit 2 the biggest Blobs items were the frame bootstrap (1.20 MB), the title backgrounds for every aspect and the
logo (0.13–0.24 MB each, several fetched twice in the same load). All were `cc=no-store`.

**Was it verified before? No.**
- `gm qa games-cache` measures only the games-list logo and thumbnail. Its last run, on 12-15 (`~/.local/state/ogm/qa/games-cache/`),
  recorded `"cacheControl":"no-store","cache":"network"` on the second load and still reported `"ok":true`.
- `qa-phone-performance` records load times, not bytes.
- Kevin's own device test (#340) said "seems the same slow" and is on hold for his devices.

**Open:**
- **#3009** "Game assets download once per device: persistent content-addressed cache" (agent:queued, priority 1). Design:
  one Cache Storage keyed by sha256, an immutable `/api/v1/artifacts/blob/<game>/<build>/<sha256>` route, and the
  per-asset version manifest Kevin added.
- #340: device proof.
- #2993: slow boots.
- #3033: QA HTTP cache.
- Proposed addition to #3009's acceptance: make `gm qa games-cache` (or a new play check) load a game twice and **fail**
  when the second load moves more than a small budget (e.g. 5 % of visit 1). Run it on the preview after each deploy, so
  "doesn't re-download" stays proven.

## Method

- Netlify: CLI logged in on the host. Token read in code and never printed. Calls: `listSites`, `listSiteDeploys`,
  `listAccountsForUser`, `/accounts/<slug>/bandwidth`.
- Logs read: `executor/auto-update.log`, the deploy job log, and `journalctl --user -u ogm-web-preview-build|ogm-auto-update`.
- Browser: Playwright 1.64 Chromium (headless), run in `ogm-heavy.slice` with MemoryMax=4G and site isolation off so CDP sees
  the game frame. The QA maker session came from `ogm-qa-session --out <scratch>`, which leaves the shared `qa.env` alone.
  Screenshots and raw JSON are in the session scratchpad, not committed.
- Ticket facts: `gh issue view` / `gh pr view`. Background research on #2520, #3009 and the CDN spike came from a
  read-only sub-agent and was spot-checked against `gh` and the code above.
