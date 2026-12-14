# CDN and edge caching for Open Game Maker (spike, 2026-12-14)

Kevin 12-14: "research spike how we would benefit from a caching layer like cloudflare. if so, please notify me." and
"i mostly want to treat the NUC as the coldstorage and a fallback for serving assets, but ideally we optimize heavily with
external cache." Also open to YouTube trailers ("probably a later optimization").

Read-only spike: nothing was signed up for, no DNS changed, nothing spent. It builds on
[`../2026-12-14-netlify-usage.md`](../2026-12-14-netlify-usage.md) (what used the Netlify credits).

## Answer in brief

Yes, it's worth doing. The recommendation is **option (b)**:

- the app shell and the site move to Cloudflare Workers static assets;
- one Worker keeps `/api`, `/auth`, `/blobs` and the web-shell paths same-origin on `weaver.makeopen.games` and proxies
  them to the NUC through a Cloudflare Tunnel;
- R2 holds an edge copy of every content-hashed game asset and trailer.

The NUC stays the origin, source of truth and fallback.

**Cost.** About **$5 a month** (Workers Paid), whatever the traffic.

**What it removes.** All three Netlify cost lines go away: bandwidth, requests and deploys. Deploys become free and
unlimited, so Kevin's one-deploy-a-night rule is no longer needed for cost.

**What it changes on the auth side.** Nothing. The cookie domain and the passkey rpID stay as they are, because the app
hostname doesn't change.

**What Kevin has to do:**

- create a Cloudflare account;
- move makeopen.games's nameservers from Namecheap to Cloudflare;
- approve $5 a month;
- decide whether published game builds (which contain pack assets) may sit in R2.

Do **first**, whatever is decided here: core #2999 (QA off prod) and #3000 (the stray automation running as Kevin).
Together they remove most of today's traffic on any host.

## 1. What we serve today (the facts this is priced on)

| | Observed Nov 30–Dec 14 (15 days) | Per month, current pattern | Per month after #2999/#3000 (estimate) |
|---|---|---|---|
| Netlify bandwidth | 109 GB | ~230 GB | ~30 GB (real users ~20 opens/day, trailers, media) |
| Proxied requests | ~3 a second | ~7 M | ~1.5 M (fewer after #3002 polling cuts) |
| Production deploys | 63 | ~150 | ~30 (nightly policy) |

### Where the bytes and requests come from

**Netlify `ogm2000` (weaver.makeopen.games).** It serves:

- the SPA (2.8 MB JS, hashed and immutable);
- `/town` bake files (`no-cache`, not hashed);
- `/art` (no cache rule).

It also proxies these to the NUC as 200 rewrites:

- `/api/*`, `/auth/*`, `/blobs/sha256/*`;
- every web-shell path (`/g/*`, `/:slug`, …).

The target is the API Funnel `applekid.tailee0e71.ts.net:8443`. Source: `apps/web/tools/redirects.mjs` in `~/ogm-stack`.

**Trailers.** They come through `/api/v1/artifacts/media` with `no-store`, about 9.5 MB each, and the games screen loads
them with `preload="auto"`.

**Games host (`ogm-games`, :10000).** It is public through Tailscale Funnel and is **not** on Netlify.

- It authorises every request against a play grant (`services/games-host/src/server.ts`, `checkAuthorization`).
- Content-hashed build assets (`a/<sha256>.<ext>`, `_a/<sha256>.mp4`) are sent `private, max-age=31536000, immutable`.
  `private` means browsers may cache them but no shared CDN may.
- Entry HTML, `/p/ /d/ /l/ /g/ /a/` and the hot-reload paths are `no-store`.
- On disk: 51 GB across all builds. Only live builds plus the deduplicated `_a` blobs need an edge copy.

**Websockets.** `/ws/rooms` (rooms, :4302) and `/ws/voice` (:40400) go direct to the Funnel on :8443, not through Netlify.

**Public surface today (`tailscale serve status`).** Funnel exposes **:8443** (API, rooms and voice websockets) and
**:10000** (games host) to the internet. Everything else is tailnet-only:

- :4010, the aiur OGM daemon;
- :443/4011 and :4001;
- :8444, the preview.

So the Netlify proxy hides nothing: the NUC's API is already publicly reachable at its Funnel URL.

**DNS today (`dig`, read-only).**

- makeopen.games uses **Namecheap BasicDNS** (`dns1/dns2.registrar-servers.com`).
- The apex `A` is `75.2.60.5` (Netlify's load balancer). `weaver` and `www` are CNAMEs to `ogm2000.netlify.app`.
- Mail uses Namecheap **email forwarding**: MX `eforward1–5.registrar-servers.com` and SPF
  `include:spf.efwd.registrar-servers.com`.
- There is also a `send.` CNAME to `send.forge.rmta.net` (outgoing mail) and DMARC `p=none`.

The email forwarding only works while Namecheap hosts the DNS. Moving the nameservers means replacing it, for example with
Cloudflare Email Routing (free), and copying every record across first.

### Netlify prices (pricing page, 12-14)

- Pro is $20 a month and includes 3,000 credits.
- Extra credits cost **$10 per 1,500**.
- Bandwidth costs **20 credits/GB**, requests **2 credits per 10k**, and a production deploy **15 credits**.

The usage doc used 10 credits/GB. Our team may be on an older rate card, but bandwidth plus deploys dominate either way.
Netlify bills every byte and request it serves, **cache hit or not**: caching on Netlify protects the NUC but does not
lower the Netlify bill.

## 2. The options, priced

### (a) Cloudflare in front of Netlify (orange-cloud proxy, cache rules)

**Monthly cost:**

- Cloudflare: $0 (free plan).
- Netlify: still $20 plus overage on everything Cloudflare can't cache. That is every API request (now paid twice in
  latency: Cloudflare → Netlify → NUC) and every cache miss.
- Deploys still cost 15 credits each.
- Roughly $20–40 a month today and $20 after the QA fix. The savings are only the hashed static bytes.

**Problems:**

- Netlify documents proxying it through another CDN as unsupported. It breaks their certificate provisioning and cache
  invalidation on deploy.
- Trailers and game media cached by Cloudflare's **free CDN** run into the large-file clause (section 3).
- It needs the same nameserver move as (b) and gains far less.

**Caching:**

- Hashed assets: good.
- Trailers: a TOS problem.
- Game builds: untouched (they don't go through Netlify).

**Edge share:** low. Rank **4**.

### (b) Cloudflare Workers static assets, Tunnel to the NUC and R2 (recommended)

**Layout:**

- `weaver.makeopen.games` → one Worker:
  - Static assets: the `apps/web` dist. Requests to them are **free and unlimited** and never touch the NUC.
  - `run_worker_first` for `/api/*`, `/auth/*`, `/blobs/*` and the web-shell paths: the Worker `fetch()`es the tunnel
    origin, protected by a Cloudflare Access service token so only the Worker can reach it.
  - Same origin as today, so cookies, CSRF checks and the passkey rpID are unchanged.
- `makeopen.games` (site) → a second Worker with static assets only.
- Games host → a Tunnel hostname for the gated entry files (`index.html`, manifests, drafts: kept `no-store`).
- A media hostname → an R2 bucket. It holds every content-addressed blob (`a/<sha256>.*`, `_a/<sha256>.mp4`), cached
  everything for a 1-year edge TTL, `immutable`.
- `cloudflared` on the NUC as a systemd user unit, with explicit ingress rules and a catch-all `http_status:404`.

**Monthly cost:**

| Item | Free-tier limit that matters | Our use | Cost |
|---|---|---|---|
| Zone (CDN, DNS, Tunnel, Access ≤50 users) | free plan | | $0 |
| Workers static assets | requests free and unlimited; 20k files per version (free), 100k (paid); 25 MiB per file | ~1,000 files, biggest 2.8 MB | $0 |
| Worker invocations (API proxy) | free: **100k/day**, which today's ~225k/day QA traffic would exceed and get 429s; paid: 10 M/month included, then $0.30 per M | 1.5–7 M/month | **$5** (Workers Paid) |
| R2 storage | 10 GB-month free; $0.0185/GB-month from 2027-01-01 | ~10–20 GB of live builds + blobs | $0–0.20 |
| R2 operations | Class A 1 M/month free (writes on publish); Class B 10 M/month free (reads on edge misses only) | thousands | $0 |
| R2 egress | **free** | 30–230 GB | $0 |
| Deploys | unlimited Worker versions; our builds are local, so Pages build limits (500/month) don't apply | 30–150 | $0 |
| Tunnel | free; proxied request bodies capped at **100 MB** (free/Pro), responses not capped; 125 s first-byte timeout (524) | uploads go through the API: check the biggest | $0 |

**Total: about $5 a month** at either volume. The equivalent Netlify bill would be about $55 a month at the current
pattern, or $20 after the QA fix.

**Caching:**

- Hashed app assets: edge plus browser `immutable`.
- Game builds: R2 behind the cache, keyed by sha256, so no purge is ever needed.
- Trailers: R2 serves `Range` natively, and the edge answers 206s from the cached object. Free-plan cacheable size is
  512 MB per file; trailers are 2–10 MB.

**Websockets:** proxied on every plan and through Tunnel. A Worker can pass one through (it counts as one request).

**Edge share:** the highest. Rank **1**.

### (c) Netlify alone, with better caching (core #3001–#3003)

**Monthly cost:** $20 after the QA fix, about $55 at today's pattern if Kevin turns on auto top-up.

**What it does well:**

- `Netlify-CDN-Cache-Control` with `stale-while-revalidate` can cache proxied responses. They aren't cached by default,
  and `durable` doesn't apply to proxies.
- Purge works by cache tag (twice per 5 s per tag).

**What it can't do:**

- Every hit is still billed bandwidth and requests, so it saves NUC load, not credits.
- Deploys stay at 15 credits.
- When credits run out, Netlify **disables every site on the team**. That happened on 12-13 and 12-14, and took down
  weaver, makeopen.games, aiur.team, khala and the rest.
- Game builds are not on Netlify at all.

**Edge share:** medium. Rank **3**.

The tickets are still worth landing whatever host is chosen. #3001 and #3003 (hashed paths, immutable headers,
`preload="metadata"`) are the prerequisites for any CDN.

### (d) Bunny CDN (pull zones, optionally Bunny Storage)

**Monthly cost:**

- $0.01/GB for North America and Europe, or $0.005/GB on the volume network.
- **No request fees**, $1 a month minimum.
- 230 GB is about $2.30; 30 GB costs the $1 minimum.
- Bunny Storage starts at $0.01/GB.

**What it does well:**

- A pull zone in front of the NUC (games host, media) gives the edge-cache shape Kevin wants, with "serve stale while the
  origin is offline" and a purge API.
- Its terms don't restrict video on the CDN.

**Gaps:**

- It doesn't replace Netlify for the app shell and same-origin API by itself. You'd either keep Netlify for that (still
  about $20 a month plus the deploy credits) or serve the whole `weaver` hostname through a Bunny pull zone with
  bypass-cache rules for `/api`.
- Websockets and auth-cookie behaviour through a pull zone **were not verified in this spike**.
- The NUC origin would stay public on the Funnel. Bunny has no tunnel product.

**Edge share:** high for bytes, but a two-vendor split. Rank **2**: a reasonable fallback if Kevin doesn't want a
Cloudflare account.

### Ranking against Kevin's goal

| Rank | Option | Edge share of bytes | NUC offline | Deploy cost | Monthly cost |
|---|---|---|---|---|---|
| 1 | (b) Workers + Tunnel + R2 | ~95 %+ | app shell and every game asset still load (from Worker assets and R2); API features fail | free | ~$5 |
| 2 | (d) Bunny pull zones (+ Netlify) | ~90 % | cached assets served stale | Netlify credits | ~$21–23 |
| 3 | (c) Netlify, better caching | Netlify app bytes only | app shell up; trailers and games down | 15 credits each | $20–55 |
| 4 | (a) Cloudflare in front of Netlify | partial | partial | 15 credits each | $20–40 |

## 3. Edge design for (b): cache keys, purge, video and NUC offline

**Success metric.** Taken from Cloudflare's GraphQL analytics (`cacheStatus`, `edgeResponseBytes`) and the NUC's
games-host and API logs. Add it to the hourly health check.

- **Bytes from the edge: ≥ 95 %.** Bytes leaving the NUC should come only from first fetches and the API.
- **Cache-hit ratio on cacheable paths: ≥ 95 %.** These are hashed paths, so it should approach 99 % once warm.
- **Requests from the edge overall: ≥ 60 %.** API polls are uncacheable. This rises when #3002 moves polls onto the
  notification stream.

**Cache keys:**

- Content-hashed paths only: `/assets/<name>-<hash>.js`, `a/<sha256>.<ext>`, `_a/<sha256>.mp4`.
- The query string is ignored on those paths (a cache rule).
- No cookie in the key; assets are never personalised.

**Immutable paths:**

- Change the games host to send `public, max-age=31536000, immutable` for **verified content-addressed** assets only.
  Today it sends `private`.
- Hash the `/town` bake files and `/art` files (#3003).
- Serve trailers from `_a/<sha256>.mp4` rather than `/api/v1/artifacts/media` (#3001).

**Purge on publish:**

- Nothing to purge for hashed objects.
- What changes on publish are pointers: the game's build id in the API response, and the entry `index.html` or manifest.
  These stay `no-store` (or `s-maxage=30, stale-while-revalidate=300` for public games only).
- `og-publish.sh` gains one step:
  1. upload the build's new blobs to R2 (skip existing keys);
  2. then flip the pointer.
- An optional `purge_cache` by URL for the entry files. Purge by URL is available on every plan.

**Range requests for video:**

- R2 handles `Range`.
- Cloudflare's cache serves 206s from a cached full object. On a miss it fills the whole object first; at 2–10 MB per
  trailer that's fine.
- Safari needs correct `Accept-Ranges` and a 206 on the first `bytes=0-1` probe. R2 does this.

**NUC offline:**

- The app shell, site, game assets and trailers keep serving from Workers assets and R2. Nothing to revalidate.
- Entry files and the API fail. Mitigations:
  - public entry files get `stale-if-error=86400`;
  - the Worker returns a clear offline response for `/api/me`, and the app shows an offline state.
- A game whose entry file is cached and whose assets are in R2 stays playable offline, unless it needs rooms.

**Fallback (the NUC as cold storage):**

- The media Worker reads R2 first. On a missing key it fetches from the games host through the Tunnel and writes the
  object back to R2. So the NUC is the source of truth, and R2 is a rebuildable edge copy.

**Private games:**

- The play grant stays on the NUC for entry files and manifests.
- Content-hashed blobs become **capability URLs**: 256-bit names, learnable only from a manifest the grant protected.
  Trade-off: a revoked player who kept a URL can still fetch that one file.
- If that isn't acceptable for some game, its blobs go through the Worker with a short-lived signed token instead. That
  is still inside the 10 M included invocations.

## 4. Risks

**Cloudflare's CDN terms.**

- The free, Pro and Business CDN must not be used for "video or a disproportionate percentage of pictures, audio files,
  or other large files" unless they go through a paid service. The terms name "the Developer Platform, Images, and
  Stream" as examples.
- R2 and Workers are the Developer Platform. So trailers and game binaries served **from R2 (or Workers assets)** through
  a custom domain are the sanctioned path.
- Serving them from the NUC through the plain orange-cloud cache is the risky path, and that applies to options (a) and
  plain-tunnel caching.
- Stream (paid per minute) is not required for 2–10 MB loops.

**Tunnel security vs today.**

- Today the internet reaches the NUC on Funnel :8443 and :10000 directly; Netlify adds nothing.
- With a Tunnel:
  - the connection is outbound-only: no inbound port and no Funnel;
  - Cloudflare's DDoS protection, WAF and rate limiting sit in front;
  - ingress is an explicit allow-list (API on 4303, rooms 4302, voice 40400, games 10000), with a 404 catch-all;
  - the API origin hostname is reachable only with the Worker's Access service token.
- After cutover, turn **off** Funnel on :8443 and :10000. That is a net reduction in public surface.
- New risk: a compromised Cloudflare account or `cloudflared` token reaches those four NUC ports. Mitigations:
  - hardware-key 2FA on the account;
  - the tunnel token only in `~/.config/ogm`;
  - `cloudflared` run in `ogm-prod.slice`.

**aiur dashboards.**

- Never in the tunnel ingress; they stay tailnet-only on :4010, :4011 and :4001. Nothing in this plan exposes them or
  any port Funnel doesn't expose today.
- The tunnel config must be checked by the hourly health audit (no ingress to 40xx/4011), the same as the serve routes.

**Auth cookies:**

- The app keeps `weaver.makeopen.games` and the API stays same-origin through the Worker, so Better Auth's host-only
  cookies, `trustedOrigins` and the magic-link origin are unchanged.
- Don't move the API to an `api.` subdomain. That would need a `Domain=makeopen.games` cookie, which also widens it to
  the games host.

**Passkey rpID:**

- `rpID` is `new URL(appOrigin).hostname` = `weaver.makeopen.games` (`services/api/src/auth/auth.ts:142`).
- Same hostname, so existing passkeys keep working. Changing the app hostname would orphan every passkey.

**Games origin:**

- It is cross-site today (`ts.net`), which the sandbox and CSP rely on.
- Moving it under `*.makeopen.games` would make it **same-site** with the app. A malicious game's requests to the app
  would then be same-site for `SameSite=Lax` cookies.
- So the games host and media need a **separate registrable domain** (about $10 a year, a Kevin spend), or they stay on
  the `ts.net` Funnel with only media moved.
- Update `OGM_GAMES_ORIGIN`, the games-host CSP and the app's `frame-src` and `media-src`.

**DNS migration:**

- The nameserver move goes from Namecheap to Cloudflare. A CNAME (partial) setup is Business-only.
- Copy every record first: MX/SPF forwarding, `send.` CNAME, DMARC, apex.
- **Replace Namecheap email forwarding** with Cloudflare Email Routing (free) and test it before switching.
- Lower the TTLs a day ahead.
- Netlify keeps serving until the records flip.
- The other Netlify sites (aiur.team, khala.aiur.team, …) are on other domains and are unaffected.

**Websockets idle timeout:** Cloudflare drops an idle websocket after about 100 s. Rooms and voice must send heartbeats;
check before cutover.

**Upload size:** proxied request bodies are capped at 100 MB on free and Pro. Any upload route larger than that must
chunk (asset uploads, voice audio).

**Pack assets:** published builds contain paid pack files. Putting them in R2 is distribution of the built game, not
processing, but it is a new cloud copy, so it needs Kevin's OK (see section 6).

## 5. Build order (tickets with dependencies)

| # | Ticket | Layer | Depends on |
|---|---|---|---|
| 0 | core #2999 QA → tailnet preview; #3000 stop the stray Kevin-account automation | core | none (do now) |
| 1 | Immutable, public, content-hashed: #3001 (trailers to `_a/<sha256>.mp4`, `preload="metadata"`) and #3003 (hash `/town`, `/art`; no source maps); games host sends `public, immutable` for verified hashed assets | core | none |
| 2 | Zone plan: export the Namecheap records into a reviewed zone file; Email Routing plan; TTLs lowered | core (docs) + **Kevin** | none |
| 3 | **Kevin:** create the Cloudflare account (hardware-key 2FA), add the zone, enable Email Routing, switch nameservers | Kevin | 2 |
| 4 | `cloudflared` systemd user unit in `ogm-prod.slice`: ingress allow-list + 404 catch-all; Access service token on the API origin; health audit checks the ingress | core (ops) | 3 |
| 5 | Worker `weaver`: static assets from the `apps/web` dist; `run_worker_first` proxy for `/api`, `/auth`, `/blobs` and web-shell paths; websocket pass-through; offline response; wrangler deploy in `auto-update.sh` | core | 4, **Kevin $5/month** |
| 6 | R2 bucket + media hostname + cache rule; `og-publish.sh` uploads new blobs before flipping the pointer; media Worker R2-first with NUC fallback and backfill | core + executor | 1, 3 |
| 7 | Games origin: separate registrable domain (**Kevin**, ~$10/year) via the Tunnel; `OGM_GAMES_ORIGIN`, CSP, `frame-src`/`media-src` | core | 4, Kevin |
| 8 | Site `makeopen.games` → Worker static assets (`apps/site`) | core | 3 |
| 9 | Cutover check on Kevin's iPhone (passkey, magic link, a game, rooms, voice, trailer), then **turn off Funnel :8443 and :10000** | core | 5, 6, 7, 8 |
| 10 | Edge metrics in the hourly health check (bytes from the edge, hit ratio, alert below 90 %) | core | 9 |
| 11 | *(Later, optional)* YouTube trailers (section 7) | core | 9 |

The Netlify `ogm2000` and `makeopen-site` projects can be kept, without deploys, for a week as rollback, then removed.

## 6. What needs Kevin

1. **Account:** a Cloudflare account (free), ideally on a hardware key.
2. **DNS:** change makeopen.games's nameservers at Namecheap to Cloudflare's, after the copied records and Email Routing
   check out. This replaces Namecheap's email forwarding.
3. **Spend:** Workers Paid **$5 a month**. R2 should stay within the free tier, a few cents at most. Optionally a second
   domain for the games host (about $10 a year).
4. **Decision:** OK to store published game builds (with pack assets) in Cloudflare R2.
5. **Unrelated to this plan:** whether to buy Netlify credits to bring the sites back before Dec 31.

## 7. YouTube trailers (later, optional)

- **Upload:** unlisted, not public. Unlisted keeps trailers out of search and channel pages until a game launches.
- **Upload flow:** the YouTube Data API needs OAuth on Kevin's account (one consent, then a refresh token on the host).
  Upload quota is now its own bucket (100 uploads a day per project). Since 2026-11-02 the docs say uploads from
  unverified projects are no longer forced private; confirm with one test upload.
- **Privacy:** embed from `www.youtube-nocookie.com` behind a click-to-load facade: a poster image from `i.ytimg.com` or
  our own, with no iframe until tap.
- **Loops on the games screen:** keep our own muted `<video>` loop from R2 (`playsinline muted loop`). A YouTube iframe
  can autoplay muted (`autoplay=1&mute=1&playsinline=1&loop=1&playlist=<id>`), but it brings YouTube branding, a title
  bar, and related videos at the end (`rel=0` only limits them to our channel). That clashes with the glass UI.
- **Mobile Safari:** inline playback needs `playsinline=1`.
- **CSP:** add `frame-src https://www.youtube-nocookie.com` and `img-src https://i.ytimg.com`, and the embed brings in
  YouTube scripts.
- **When it helps:** if trailer bytes ever dominate R2 or edge cost, or for public sharing. With R2's free egress there
  is no cost reason to move now.

## Sources

- Cloudflare CDN service terms (large-file clause): https://www.cloudflare.com/service-specific-terms-application-services/
- R2 pricing: https://developers.cloudflare.com/r2/pricing/
- Workers pricing: https://developers.cloudflare.com/workers/platform/pricing/
- Workers limits (static asset files and sizes): https://developers.cloudflare.com/workers/platform/limits/
- Workers static assets billing: https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/
- Netlify caching (proxy caching, purge by tag): https://docs.netlify.com/platform/caching/
- Netlify pricing (credit rates): https://www.netlify.com/pricing/
- Bunny CDN pricing: https://bunny.net/pricing/cdn/
- Cloudflare upload and Tunnel limits (secondary): https://fast.io/resources/cloudflare-upload-limit/,
  https://community.cloudflare.com/t/max-upload-size/630925
- YouTube upload quota and private-lock reversal (secondary; confirm against Google's revision history):
  https://www.shipcontent.com/blog/youtube-api-uploads-no-longer-forced-private,
  https://renderly.video/blog/youtube-api-upload-limit-videos-per-day

**WORTH IT: yes.** About $5 a month on Cloudflare (Workers + Tunnel + R2) replaces Netlify's per-GB, per-request and
per-deploy credits, which disabled every site twice this week. It also serves ~95 % of bytes from the edge, with the NUC
as origin and fallback, without changing the app hostname, cookies or passkeys. It needs Kevin's Cloudflare account, the
nameserver move and $5 a month.
