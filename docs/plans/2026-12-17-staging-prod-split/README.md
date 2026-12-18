# Staging on the NUC, prod on Railway: architecture (2026-12-17)

Kevin's ask, 2026-12-17:

- Prod backend on Railway: the API, the database and live multiplayer. Railway never serves asset bytes. Multiplayer
  there carries only compressed game state.
- The NUC stays the agent workhorse and serves dev/staging. People reach the preview from outside through a Cloudflare
  Tunnel, never openly on the internet.
- Edits turn around fast. A request in the editor files a ticket, an agent edits on the NUC, and Kevin gets a preview URL
  and a screenshot. He gives a thumbs up or down and iterates.
- Approval promotes: the code merges to main, changed assets (by hash) upload to the CDN, and prod serves the approved
  version fast on any device.
- Devices cache assets by hash for about a year and download only changed hashes.
- The UI follows the Claude Design boards, with the design-parity rule.
- Agents control the domain on request through a scoped Cloudflare API token.

Built on [the 12-17 deploy audit](../../meta/2026-12-17/kevin-deploy-cdn-cache-audit.md) and
[the 12-14 CDN spike](../../research/2026-12-14-cdn-caching/README.md). Nothing here was deployed, signed up for or
changed. Interactive version: https://claude.ai/artifact/7Drb3TcEyeUL2GKhV42CY2

## 1. Problem

- **Prod is the NUC.** The API (`services/api`), the SQLite database (`OGM_DATA_DIR/ogm.sqlite3`, 69 MB), rooms
  (`services/rooms`) and the games host (`services/games-host`) all run on the NUC. They are public through Tailscale
  Funnel on :8443 and :10000. A busy build, a render or Zomboid competes with players, and a home uplink carries every
  byte.
- **Staging and prod are the same data.** The tailnet preview (`ogm-web-preview`, :8444) talks to the same API and
  database as prod. No step separates "Kevin is iterating" from "players see it".
- **Edits are slow to reach Kevin.** From the 11-29 cycle-time study:
  - a review round takes a median of 45 min (p90 453 min) to become a card Kevin sees;
  - ready games tickets wait a median of 7 min to dispatch (p90 13 h);
  - only about 15 % of a ticket's life is agent work.
  Kevin answers a visible card in a median of 11 min. He is not the bottleneck.
- **Devices download games again.** A second Blobs load moves 6.32 of 6.66 MB, because game bytes are `no-store` (#3009).
- **Prod web is stuck.** The 05:30 PT Netlify deploy failed its API-origin preflight. The live app is still the
  Dec 14 build (#3305).

## 2. Solution

Split the system by job. Agents and every mutable draft live on the NUC (**studio**). Players and approved versions
live on Railway and the CDN (**prod**). One promotion step moves an approved game version from studio to prod.

**In scope:**
- the topology below;
- the API role split;
- promotion;
- data sync;
- the Tunnel and Access in front of the preview;
- the edit fast path and its stage clock;
- the editor review UI (design first);
- Railway deploys and rollback;
- agent DNS control.

**Out of scope:**
- moving agents, builds or renders off the NUC;
- a Postgres rewrite;
- fork staging (#3226, a different flow).

### Decisions

- **A. Keep SQLite.** Prod runs the same `better-sqlite3` database (`packages/db/src/open.ts`) on a Railway volume, with
  continuous backups to object storage.
  - Why: only `@ogm/api` opens the DB (rule D-DB), migrations already run at boot (`packages/db/src/migrate.ts`), and
    69 MB fits a Hobby volume (5 GB cap).
  - Rejected: Postgres. It means rewriting 88 migrations and every Drizzle query, for no load we have.
- **B. One API codebase, two roles.** Add `OGM_API_ROLE=prod|studio` and filter route contexts in
  `services/api/src/app/routes-scan.ts`.
  - The prod role mounts only player routes. Studio keeps everything.
  - Why: the API is wired to the NUC (`AIUR_API_URL` must be loopback; `OGM_COMMIT_INTERNAL_URL`,
    `OGM_BUILDER_WORKSPACES_ROOT`, `OGM_GAMES_ROOT`, `OGM_INTAKE_DIR`). The prod role must refuse to boot with those set.
- **C. The NUC only dials out.** Studio → prod calls (promotion, sync, deploys) go out from the NUC to Railway, the CDN
  and Cloudflare. Nothing on the internet calls into the NUC except through the Tunnel, which sits behind Access.
  - This keeps Kevin's 12-17 rule from #3305 ("no public API for the NUC") while allowing the access-gated preview he
    asked for the same day.
- **D. Editing happens on staging.** The prod app's Edit and agent-chat entry points open the staging host.
  - Prod serves play, accounts, saves, invites and rooms.
  - Why: every agent feature needs the NUC, so routing it through prod would add a relay with no benefit.
- **E. Approval is the only content gate.** A thumbs-up on the review card promotes that game version. Core backend
  code promotes itself to Railway once the staging preview's post-deploy checks pass (fleet never waits on Kevin).
- **F. Assets never touch Railway.** All game files, media and blobs are served from the CDN by sha256 (#3307).
  - The prod API serves JSON: manifests, grants and tokens. Byte routes return `404` in the prod role.

## 3. Design

### Topology

| Part | Runs on | Serves | Status |
|---|---|---|---|
| App shell (`apps/web` dist) | Netlify today; Cloudflare Workers static assets after the DNS move (card) | `weaver.makeopen.games`, with a same-site proxy for `/api` and `/auth` to Railway | changes (#3305) |
| Prod API (`services/api`, role `prod`) | Railway service `api` with a 1 GB volume for SQLite | auth, games list, grants, saves, invites, versions, play and room tokens | new role |
| Rooms (`services/rooms`) | Railway service `rooms`, private network to `api` | `wss://` rooms; state only | moves (#3309) |
| CDN (R2 or Bunny, card) | Cloudflare | `<sha256>.<ext>` objects, immutable for 1 year; prod game entry through a Worker with a play token | new (#3307, #3324) |
| Studio API, games host, preview, aiur, workers | the NUC | everything agent-related, live previews `/live/<slug>/<ticket>` | exists |
| Cloudflare Tunnel + Access | `cloudflared` on the NUC | `preview.<domain>` (and the staging games origin) for allowed emails only | new (#3315) |
| DNS | Cloudflare (moved from Namecheap) | zone, Email Routing replacing Namecheap forwarding | Kevin + #3317, #3318 |

After cutover, Funnel :8443 and :10000 turn off. The NUC is tailnet-only, except for the Access-gated Tunnel.

### Flow: edit → preview → approve → promote

1. Kevin speaks or types "change this map" in the editor on the staging host.
2. The studio API's game conversation (`services/api/src/game-conversation`) files a `lane:creator-edit` ticket with
   the game, scene and his words. It shows "Working" at once.
3. aiur dispatches the ticket to a warm workspace on the NUC. The worker edits and builds incrementally.
4. A new live generation publishes `/live/<slug>/<ticket>` (`services/api/src/previews/live.ts`). The studio takes a
   phone still with `gm look` and raises the review round (`services/api/src/review-rounds`).
5. Kevin gets a card in the editor and a push notification: the preview link, the still, and thumbs up or down.
6. **Thumbs down:** his words go back to the worker as a rework (`review-rounds/rework.ts`), and the loop repeats from
   step 3.
7. **Thumbs up:** `advanceApproval` (`review-rounds/approval.ts`) starts the promotion:
   - merge the PR (`og-merge` path, per-game CI);
   - build the release; `gm publish` uploads the new hashes to the CDN and HEAD-verifies them (#3307);
   - studio calls prod `POST /internal/promotions` with the version manifest;
   - prod flips the game's live version, and the card shows "Live".
8. A device loading the game reads the manifest from the prod API and fetches only the hashes missing from its Cache
   Storage (#3009).

### Latency budget

| Step | Today | Target | How |
|---|---|---|---|
| Ask → ticket | no ticket: editor chats open an individual aiur conversation (#1450); filing is by hand | ≤ 10 s | #3312: the conversation files the ticket |
| Ticket → worker running | median 7 min, p90 13 h (games, ready → dispatched); workspace hooks may run up to 25 min | ≤ 60 s | #3313: `lane:creator-edit` priority, warm workspace, light hooks |
| Worker edit | median 1.25 h of turns per whole core ticket | 2–4 min per small edit | low effort first rung (fidelity ladder) |
| Edit → live preview | not measured | ≤ 60 s | #3313: incremental build; live generation already exists (#1493) |
| Preview → card visible | median 45 min, p90 453 min | ≤ 15 s | #3312: auto-raised round plus a push |
| Kevin's thumbs | median 11 min | his time | |
| Thumbs down → next preview | rework waits are 24 % of a games ticket's life | ≤ 3 min | same worker thread, #3313 path |
| Thumbs up → merged | games merged → prod median 6 min | ≤ 6 min | per-game CI only |
| Merged → live on prod | publish to the NUC games host | ≤ 90 s | upload only new hashes, then one promotion call |
| Device load of the new version | 95 % downloaded again | only changed hashes (Blobs' last update: 2.3 of 76.6 MB) | #3009 |

**Goals:** first preview within 5 min (p50), each further round within 3 min, and approval to prod within 8 min. #3311's
stage clock measures each row, so we can see which step regresses.

**Core backend code:**
- Today: merge to main → staging preview takes up to about 40 min (30-min poll, stack build, then a 5-min preview build).
- Target: push-triggered staging under 10 min. Then a Railway deploy under 5 min once the staging checks pass (#3323).

### Preview access

- Cloudflare Access sits in front of `preview.<domain>`. Its email allowlist is the gate (free for up to 50 users).
  Inside the app, the existing per-game edit grants decide who may edit which game.
- **The card decides the allowlist:** owner only, or family.
- Sign-in on staging uses the emailed code (#2948). Passkeys are bound to `weaver.makeopen.games` (`rpID` in
  `services/api/src/auth/auth.ts`), so they won't work on the preview hostname. That's acceptable for staging.
- **Staging game frames need a separate origin.** Today it is the Funnel :10000.
  - Access cookies don't reach sandboxed third-party frames in Safari.
  - So the staging games hostname bypasses Access and relies on the games host's own grant check
    (`services/games-host/src/authorization-check.ts`, with `OGM_ENFORCE_FRAME_ASSET_AUTH` on).
  - #3315 proves this in WebKit before Funnel turns off.

### Data: migration and sync

- **Cutover (#3319, inside #3308):**
  1. Put the NUC API in maintenance (writes refused).
  2. Take a `sqlite3 .backup` and run `PRAGMA integrity_check`.
  3. Upload to the Railway volume and boot the prod role. Migrations run at boot.
  4. Point the app-shell proxy at Railway.
  5. Smoke-test sign-in, play and rooms.
  - Rollback: point the proxy back at the NUC, which still holds the pre-cutover file.
  - Blobs in `OGM_BLOB_ROOT` go to the CDN by hash, not to the volume.
- **Prod → staging (#3322):** the NUC pulls users, sessions-free identity rows, family memberships and game grants from
  `GET /internal/sync/identities?since=` every 5 min, plus on demand. Staging never writes these tables.
- **Staging → prod:** only through promotion (game version, manifest, release notes, changelog), with an idempotent
  key `game:version:manifestSha`.
- **Prod-only data:** saves, scores and room history. Never copied to staging, except an anonymised fixture on request.
- **Backups:** a continuous SQLite replica to object storage (Litestream-style), plus a nightly snapshot kept 30 days.
  A restore drill runs in #3319's tests.

### Secrets, deploys and rollback

- **Secrets.** `~/.config/ogm/env/*.env` on the NUC stays the source of truth.
  - `packages/config/src/names.ts` gains a `prod: true` flag on the variables prod needs.
  - `ogm-railway-env sync` pushes only those, with the Railway CLI and a project token read from
    `~/.config/ogm/railway.token`.
  - Secrets are never printed, and never written to the repo or CI logs.
- **Deploys.** From a clean `main` checkout on the NUC:
  1. auto-update moves staging;
  2. the preview's post-deploy checks pass;
  3. `ogm-railway-deploy` runs `railway up` for `api` and `rooms`, then a prod smoke check.
  - Railway's GitHub auto-deploy stays off, so prod only gets builds that passed staging.
- **Rollback.**
  - Code: `railway redeploy` of the previous deployment.
  - Schema: migrations stay expand-then-contract, so the previous build runs on the new schema.
  - Data: a snapshot is taken before any deploy that carries a migration.
  - Game versions: a promotion back to the previous manifest, which is instant because its hashes are still on the CDN
    (reference GC keeps them).
- **Downtime.** A Railway service with a volume restarts in place on deploy, so expect a few seconds of downtime
  (provisional, measured in #3323).

### Asset tiers: hot, warm, cold (#3443)

Kevin, 2026-12-18: "many assets will go unused for months/years outside of catalogue screenshots while others in games
will be used hourly ... let's make sure we don't have to load full assets from catalogue". The library splits into three
tiers by how often a byte is read and who reads it.

| Tier | What | Where | Cache | Size (2026-12-18 inventory) |
|---|---|---|---|---|
| **Hot** | files of shipped game versions | CDN by sha256 (#3307, #3009) | immutable, 1 year, device-cached | ~20 GB of live hashes (cost table) |
| **Warm** | catalogue previews: ≤ 30 KB WebP tiles, ≤ 10 s audio clips, font specimens, model renders | R2 by sha256, behind a signed token check | private, immutable by digest | ~6 GB, ~2.0 M objects (below) |
| **Cold** | originals: 1.27 M library files under `assets-local/packs` | the NUC only | none | the whole library |

- **Hot.** Unchanged from decision F: promotion uploads a version's files by hash; devices keep them for a year.
- **Warm.** The catalogue (prod and staging) reads only previews, so browsing never needs the NUC or an original.
  - Previews are made at intake, not on first view (`gm-asset-intake`): `music_clips.py` cuts a clip for every music,
    sfx and voice card; `warm-thumbnails.js` makes every tile, atlas rows included; models and fonts get a render or a
    specimen. `preview-coverage-report.js` counts what each kind still lacks.
  - Paid packs' previews are licensed for private use only, so the warm bucket is never public: a Worker checks a
    signed, short-lived catalogue token (the same session the catalogue API already requires) before it serves a key.
    Tiles already carry the private marker the commit service refuses (`PRIVATE_CATALOGUE_TILE_MARKER`).
  - Keys are the preview's sha256, so staging and prod share one bucket and a re-cut preview is a new key.
- **Cold.** Originals stay on the NUC, where agents work on them. An original reaches the CDN only as part of a game
  version that ships it, through promotion (hot tier). The catalogue detail view's 3D viewer and full-track audio stay
  studio-only until a shipped version carries the file; prod shows the tile and the clip.

**Warm-tier size and cost** (counts from `index/catalog-search.sqlite`; tile size from 3,000 real tiles encoded by the
#3453 encoder, mean 1.85 KB, p95 5.6 KB, max 28.7 KB; clip size from the 8,804 clips already cut):

| Preview | Count | Mean size | Total |
|---|---:|---:|---:|
| Image tiles (sprites, tiles, UI, textures, maps, models with renders) | 454,086 | 1.85 KB | 0.84 GB |
| Atlas row tiles (16×16 source) | ~1,400,000 | ~0.2 KB (est.) | ~0.3 GB |
| Music clips (10 s) | 6,270 | 143 KB | 0.9 GB |
| SFX clips | 41,208 | 22 KB | 0.9 GB |
| Voice clips (lines are mostly under 10 s) | 99,574 | ~30 KB (est.) | ~3.0 GB |
| Tiles for model renders and font specimens still to make (#3455) | ~33,000 | ~2 KB | ~0.07 GB |
| **Total** | **~2.0 M objects** | | **~6 GB** |

R2 at list price: storage $0.015/GB-month after 10 GB free, so $0 a month at ~6 GB; the one-time upload of ~2 M
objects is ~1 M Class A writes over the free million (about $4.50, or $0 spread over two months); browsing reads fall
under the 10 M free Class B reads a month at today's traffic. Egress is free.

**Tickets.** #3454 backfills the existing library (tiles, atlas rows, sfx and voice clips; at ~130 ms a tile under
today's host load, the 454k tiles take most of a day on the heavy slice). #3455 makes model and animation renders, font
specimens and TGA/EXR texture previews. #3456 uploads the warm tier to R2 with the Worker token check. #3453 ships the
30 KB tile ceiling, source tiles, clip-first browsing and the coverage report.

### Cost estimate (provisional; prices from railway.com/pricing and the 12-14 spike)

| Item | Monthly |
|---|---|
| Railway Hobby: $5, including $5 of usage. API ~0.1 vCPU avg and 0.5 GB ($2 + $5); rooms ~0.02 vCPU and 0.15 GB (~$2); 1 GB volume ($0.15); ~5 GB of JSON egress ($0.25) | $5–10 |
| Cloudflare zone, Tunnel, Access (≤ 50 users), DNS, Email Routing | $0 |
| R2: ~20 GB of live hashes, free egress | $0–0.20 |
| Workers Paid, only if the Worker proxy or token checks pass 100k requests a day | $0–5 |
| Netlify Pro, while it serves the app shell | $20, or $0 after moving to Workers |
| Separate games domain (card) | ~$1 (about $10 a year) |
| **Total** | **about $10–16 with Netlify gone; $25–36 with it kept** |

Watch Railway CPU: prod API idle CPU was a defect once (#2527). #3323 reports the monthly usage.

## 4. API

| Endpoint | Role | Why | Tag |
|---|---|---|---|
| `POST /internal/promotions` `{ gameId, version, manifestSha, manifestUrl, notes, idempotencyKey }` → `201 { liveVersion }`; `409` if not verified on the CDN | prod | flips a game's live version after the CDN upload is verified | New (#3321) |
| `GET /internal/promotions?gameId=` | prod | studio reads what is live, for the card and for rollback | New (#3321) |
| `GET /internal/sync/identities?since=<cursor>` → `{ rows, cursor }` | prod | the NUC pulls identity and grant changes | New (#3322) |
| `GET /api/v1/games/:id/manifest` → `{ version, entries: [{ path, sha256, size }] }` | prod | the device cache diffs it (#3009) | Extend |
| `POST /api/v1/games/:id/play-token` → `{ token, exp }` | prod | the CDN Worker checks it before serving a private game's entry or assets | New (#3324) |
| `/api/v1/artifacts/{bytes,live-bytes,preview-bytes,media}/*`, `/blobs/*` | prod | refused (`404`) in the prod role: no bytes on Railway | Extend (#3310) |
| `POST /games/:gameId/review-rounds/:id/answer` | studio | the thumbs; a thumbs-up starts promotion | Extend (#3326) |
| `GET /live/<slug>/<ticket>` | studio | the live preview | Now (#1493) |
| `gm promote <game> [--version]`, `ogm-railway-deploy`, `ogm-railway-env sync`, `ogm-dns` | NUC CLI | host tools; dry-run first | New |

Every `/internal/*` route on prod authenticates with a dedicated promotion token (`OGM_PROMOTION_TOKEN`), never
`OGM_INTERNAL_TOKEN`, so a leaked studio secret can't write prod.

## 5. Build order

Waves, from the dependency graph. **Kevin gates:**
- **G1:** Cloudflare account and nameserver move.
- **G2:** Cloudflare API token.
- **G3:** Railway account, project and token.
- **G4:** cards answered.

| Wave | Ticket | Depends on | Gate |
|---|---|---|---|
| 1 | #3310 API roles: prod and studio | none | none |
| 1 | #3311 Edit turnaround stage clock | none | none |
| 1 | #3312 Editor request files a ticket, and its live preview raises a review card | none | none |
| 1 | #3313 Creator-edit fast path: dispatch to first preview under 5 min | none | none |
| 1 | #3314 Claude Design boards: editor thumbs review, preview link, promote status | none | Kevin's look |
| 1 | #3315 Tunnel and Access for the preview: config as code, preview origin, ingress audit | none | G1/G2 to go live |
| 1 | #3317 Zone file and Email Routing plan | none | Kevin screenshots the forwarding rules |
| 1 | #3318 `ogm-dns` agent DNS tool | none | G2 to go live |
| 1 | #3319 SQLite backup, restore and cutover tooling | none | G1 for the R2 target |
| 1 | #3307 CDN publish (in progress), #3009 device cache, #3309 phase 1 | | card |
| 2 | #3320 Container images and Railway config for `api` (prod role) and `rooms` | #3310 | none |
| 2 | #3321 Game version promotion: prod endpoint and `gm promote` | #3310, #3307 | none |
| 2 | #3322 Prod → staging identity sync | #3310 | none |
| 2 | #3327 Port the editor review boards | #3314, #3312 | design approval |
| 3 | #3323 Railway deploy from main: env sync, deploy, smoke check, rollback | #3320, #3319 | G3 |
| 3 | #3324 Prod game frames from the CDN with play tokens | #3321, #3307 | G1, G4 |
| 3 | #3326 Thumbs-up promotes | #3321, #3312 | none |
| 4 | #3309 phase 2: rooms on Railway | #3320, #3323 | G3 |
| 5 | #3308 capstone: cutover, Funnel off | #3315, #3322, #3323, #3324, #3326, #3305, #3309, #3009 | all |

**Critical path:** #3310 → #3320 → #3323 → #3309 phase 2 → #3308. Wave 1 has nine tickets, more than the NUC's usual 4–6
parallel slots, so some of the wait is capacity.

**Discovery policy:**
- An acceptance blocker becomes a new ticket that blocks #3308.
- A review finding goes back to its owning ticket.
- Nice-to-haves go in a deferred list on #3308.

The filed numbers are in "Filed tickets" below.

## 6. Open questions (Kevin's cards)

| Key | Question | Recommended |
|---|---|---|
| `preview-access` | Who may open the staging preview? | Family allowlist at Access, with per-game edit grants inside |
| `prod-backend-plan` | Railway Hobby or Pro? | Hobby ($5 a month including $5 of usage) |
| `app-shell-host` | Keep Netlify for the app shell, or move it to Cloudflare Workers after the DNS move? | Workers |
| `games-domain` | Buy a separate domain for game frames (about $10 a year)? | Yes |
| `prod-data-at-cutover` | Copy today's NUC database to prod, or start prod with family accounts only? | Copy |
| `asset-cdn-provider` (open) | R2 or Bunny? | R2, now that DNS moves to Cloudflare |
| `prod-api-path` (open) | Tunnel, Funnel or tailnet-only for the prod API? | Superseded: the prod API is on Railway, and the Tunnel serves the preview only |

## 7. Research

- [12-17 deploy, CDN and cache audit](../../meta/2026-12-17/kevin-deploy-cdn-cache-audit.md): deploy failure, bandwidth,
  preview lag, the re-download measurement.
- [12-14 CDN spike](../../research/2026-12-14-cdn-caching/README.md): Workers, Tunnel and R2 costs; cookie, passkey and
  games-origin risks. Its "API through the Tunnel" part is superseded: the API goes to Railway.
- [11-29 cycle time](../../research/2026-11-29-cycle-time/02-where-time-goes.md): where ticket and review time goes.
- [Railway pricing](https://railway.com/pricing): Hobby $5 including $5 of usage; vCPU ~$20 a month, memory ~$10 per
  GB-month, volume $0.15 per GB-month, egress $0.05 per GB; Hobby volumes are capped at 5 GB.
- [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) and
  [Access](https://developers.cloudflare.com/cloudflare-one/policies/access/): outbound-only connector; email-allowlist
  policies.

**Alternatives rejected:**
- **Fly.io or a VPS for the backend.** Kevin named Railway; #3309 phase 1 still compares latency.
- **Postgres.** See decision A.
- **Prod API through the Tunnel to the NUC.** The NUC would still be prod, against #3305.
- **Railway GitHub auto-deploy.** It would skip the staging gate.

## Filed tickets

| Ticket | Title | Wave | Blocked by |
|---|---|---|---|
| #3310 | API roles: a prod role for Railway that mounts only player routes and serves no asset bytes | 1 | none |
| #3311 | Edit turnaround stage clock | 1 | none |
| #3312 | Editor change requests file a ticket; each live preview raises a review card | 1 | none |
| #3313 | Creator-edit fast path: first live preview within 5 min | 1 | none |
| #3314 | Claude Design: editor review loop boards | 1 | none (Kevin's look) |
| #3315 | Staging preview through Cloudflare Tunnel behind Access | 1 | none (live: Kevin's Cloudflare setup) |
| #3317 | Zone file, Email Routing plan and DNS diff check | 1 | none |
| #3318 | ogm-dns: agent DNS changes through a scoped token | 1 | none (live: token) |
| #3319 | Prod SQLite: snapshot, restore, replica, dry-run cutover | 1 | none |
| #3320 | Container images and Railway config for api and rooms | 2 | #3310 |
| #3321 | Game version promotion: POST /internal/promotions and gm promote | 2 | #3310, #3307 |
| #3322 | Prod to staging identity and grant sync | 2 | #3310 |
| #3327 | Port the editor review loop boards with parity cards | 2 | #3314, #3312 |
| #3323 | Railway deploy from main after staging passes | 3 | #3320, #3319 |
| #3324 | Prod game frames load from the CDN with play tokens | 3 | #3321, #3307 |
| #3326 | Thumbs-up promotes | 3 | #3321, #3312 |
| #3309 | Rooms on Railway (phase 2; phase 1 research runs now) | 4 | #3320, #3323 (text only, not native) |
| #3308 | Capstone: cutover, Funnel off (rescoped) | 5 | #3315, #3322, #3323, #3324, #3326, #3305, #3309, #3009 |

| #3454 | Backfill catalogue previews (tiles, atlas rows, sfx/voice clips) | any | #3453 |
| #3455 | Previews for models, animations, fonts, TGA/EXR textures | any | none |
| #3456 | Warm tier: catalogue previews on R2 behind a signed token | 2 | #3454, #3307, #3315 |

Extended by comment: #3307, #3009, #3305, #3226, #2986.
