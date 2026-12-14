# Game assets download once per device (research, 2026-12-14)

Kevin 12-14: "local storage should be extremely robust so any device should only ever need to download game assets once
and then should instantly load moving forward, also saving us from using bandwidth."

Research only: nothing was changed. Code read at core main `69ca39d57` (`~/ogm-stack`, includes #2499). It builds on:

- [`client-asset-cache-2026-11-02.md`](client-asset-cache-2026-11-02.md): the Nov 2 design. Kevin accepted its decisions
  (shared `/a/<sha256>` addresses, a budget of min(1 GB, 25 % of quota), silent `persist()`, Home Screen install on iOS).
- [`2026-12-14-netlify-usage.md`](2026-12-14-netlify-usage.md): bandwidth was about a third of the credits that ran out today.
- [`2026-12-14-cdn-caching/`](2026-12-14-cdn-caching/README.md): an external edge (Cloudflare and R2) in front, with the NUC
  as cold storage.

## Answer in brief

- **The bytes are already content-addressed on the server, but the new shell throws that away.**
  - Every build's `assets/cache-plan.json` gives each file a sha256.
  - The games host keeps one deduplicated `_a/` blob store (683 MB) shared by every build.
- **The new shell keeps nothing on the device.**
  - #2499 moved game bytes into an opaque sandboxed frame, which can't use Cache Storage, IndexedDB or a service worker.
  - It loads them through a broker in the app that fetches build-scoped URLs with `cache: 'no-store'`.
  - The API answers `no-store` as well.
  - Every boot, reload and app restart downloads the whole game again. Before #2499, #1930 gave warm reloads through the
    HTTP cache, so this is a regression too.
- **Fix: move the device cache to the app origin**, which now fetches every byte anyway.
  - Store each file once in Cache Storage, keyed by its sha256, and serve hits to the frame through the existing transport.
  - Gate hits by the build's plan, which is fetched fresh and authorised.
  - Diff plans so an update downloads only changed hashes. Measured: Blobs' last update changed 2.3 MB of 76.6 MB, and
    RestoreBound's 0.6 MB of 11.9 MB.
  - Prefetch the rest after first play, and boot offline from the cache.
- **iOS is the hard part.** Safari keeps data best-effort and deletes script-written storage after 7 days of Safari use
  without interaction. Home Screen web apps have their own counter and get `persist()` more readily. The design treats
  every wipe as a re-download, never a failure, and the test plan checks both Safari and the Home Screen app on an iPhone.

## 1. How assets are cached on a device today, and where they are lost

There are five layers. In the new shell, none of them keeps game bytes across a frame reload.

| Layer | Where | What it does | New shell (#2499) |
|---|---|---|---|
| App service worker | `apps/web/public/sw.js` | Network-first navigations; caches the app's own `/town/models` and `/art` in `ogm-assets` | Passes every `/api/` request through (`sw.js:31`), so game bytes never reach it |
| Broker (app side of the transport) | `packages/host/src/asset-broker.ts` | Fetches `/api/v1/artifacts/bytes/<game>/<build>/<path>` for the frame, at most 4 at once, then posts the bytes over a MessagePort | `cache: 'no-store'` (`:311`, `:328`). There is no memory or disk cache, and a new broker is created for every frame |
| API byte route | `services/api/src/artifacts/artifact-bytes.ts` | Checks the session, entitlement and frame binding, then proxies to the games host with a proof | Answers `Cache-Control: no-store` (`:125`), so the browser HTTP cache keeps nothing either |
| SDK cache | `packages/sdk/src/assets/{cache,evict,loader}.ts` | `gm-blobs-v1` Cache Storage, an IndexedDB ledger, LRU by build with a 1 GiB / 25 %-of-quota budget, silent `persist()` | Runs inside the opaque frame, where Cache Storage and IndexedDB throw `SecurityError` ([HTML sandboxing](https://html.spec.whatwg.org/multipage/browsers.html#sandboxing); observed in Chrome: [reearth#2497](https://github.com/reearth/reearth-visualizer/issues/2497)). `prepare()` skips its warm-up only in builds made after #2499 (`cache.ts:140`); older SDKs warm every asset through the transport and get nothing back |
| Games-host worker | `packages/host/src/sw/game-cache.ts` | Pins offline-export (`?standalone=1`) builds only; otherwise passes every request through | On activate it deletes the SDK's `gm-blobs-v1` and `gm-builds-v1` (`RETIRED`, line 1), so the old shell's SDK cache is wiped too |

### Where the bytes are lost

1. **Frame reloads.**
   - The frame's memory dies with it.
   - The broker re-downloads every file, because nothing outside the frame keeps a copy.
   - #2993 adds a second cost: old SDK builds fetch every file twice in one boot (Blobs: 160 requests for 93 files), and
     the game's on-demand reads queue behind the warm-up at 4 in flight.
2. **App restarts and new days.** A fresh session repeats the full download, because nothing persists (`no-store` end to end).
3. **Origins per game.**
   - Before #2499, game caches lived in the games-host partition under the app site.
   - Old-shell frames, verify runs, top-level game links, offline exports and the old `/d/` grant URLs each had their own
     partition or key, so nothing was shared between them (#1930 accepted that limit).
   - Opaque frames have no storage of their own at all.
4. **Across versions.**
   - The transport URL contains the build id (`/bytes/<game>/<build>/<path>`).
   - Even an HTTP cache would treat an unchanged file in build N+1 as new.
   - Server-side the same bytes sit once in `_a/`.
5. **The edge.** The games host marks hashed blobs `private, max-age=31536000, immutable` (`services/games-host/src/server.ts:202`). `private` keeps them off any shared CDN, and the API route marks everything `no-store`.

### What is already right, and is reused

- **Every plan entry carries `sha256` and `bytes`**, not only the `/a/` ones.
  - Files that aren't shared also have a hash, so every byte a game loads is content-addressable.
  - The only files without one are `index.html`, the plan itself and the frame bootstrap.
- **The games host deduplicates blobs across builds** (`_a/`). It garbage-collects blobs that no build references
  (`services/games-host/src/layout.ts:83`) and writes `.br` copies for compressible files.
- **The SDK's ledger and eviction policy** (`evict.ts`: retention, drafts per game, byte budget, Web Locks) is the right
  shape. It only lives on the wrong origin.

### Measured on the NUC today (`~/.local/share/ogm/games`)

| Game | Plan entries | Full download | Changed vs the previous build | Shared |
|---|---|---|---|---|
| Blobs VS Blocks | 455 (405 shared `/a/` blobs) | 76.6 MB | 2.3 MB (6 files) | 448 of 454 hashes |
| RestoreBound | 34 | 11.9 MB | 0.63 MB (3 files) | 31 of 34 hashes |

With the cache, a repeat load downloads 0 bytes and an update downloads about 3–5 % of the game. Today every load
downloads 100 %, and old builds download some files twice.

## 2. Target design

### 2.1 Content-addressed, immutable addresses

- **Key: the sha256 from the build's plan.** On the device a file is stored as `https://<app>/ogm-cas/<sha256>`, a
  synthetic key that is never fetched. The extension and content type are kept in the stored response's headers.
  - The same bytes in any build of any game are one entry.
  - An unchanged file in a new version is a hit.
- **Network address: one content-addressed byte route** next to today's build route:
  `GET /api/v1/artifacts/blob/<game>/<build>/<sha256>`.
  - It is authorised exactly like `/bytes/` (session, entitlement, frame binding).
  - It serves the blob only when that hash is in the build's validated plan (games host `blob-index.ts` already builds this
    index).
  - Its response is `private, max-age=31536000, immutable`.
  - The game/build segment is for authorisation only: the device key is the hash, so versions and games still share entries.
- **Publish:** no change. `gm build` already writes hashes into the plan, and the publisher already writes `_a/`.

### 2.2 Who owns the cache: the app origin

The opaque frame can't hold storage, and the app already fetches every byte for it. So the cache lives in the app's origin,
which is first-party, top-level and unpartitioned. This reverses the Nov 2 premise that "all game caching lives on the games
origin", which held before #2499.

- **Broker read path.**
  1. When the frame opens, the broker fetches the build's `cache-plan.json` through the authorised route. The plan is
     `no-cache` with an ETag, so a repeat open costs one 304.
  2. It builds a `path → sha256` map from the plan.
  3. For each frame request whose path is in the map, it reads `ogm-cas/<sha>` from Cache Storage (`ogm-cas-v1`).
  4. On a hit it answers the frame from disk. Hits skip the 4-slot network queue, so 455 hits never wait behind one download.
  5. On a miss it fetches the blob route, verifies sha256 (`crypto.subtle.digest`), stores the file, then answers.
- **Files outside the plan** keep today's no-store path: `index.html`, the bootstrap, and anything a game names that the
  plan lacks (#2937 / PR #2994 bring stray files into the transport). Dev and live builds stay uncached.
- **Range requests** (audio, video): the broker slices the cached full response. A miss on a file over 32 MB streams
  from the network and is cached in the background.
- **In-session dedupe:** two requests for one hash share one fetch. This also stops #2993's double fetch for old SDKs once
  the first copy lands.
- **Service worker.** `sw.js` gets a message handler and the same `ogm-cas-v1` access.
  - It does the background prefetch (2.5) and eviction, so they survive navigation between app screens.
  - The broker remains the only thing that answers the frame, so authorisation stays in one place.
- **OPFS:** not needed at first.
  - Cache Storage and IndexedDB already share the origin quota with OPFS (MDN).
  - Cache Storage keeps a `Response` with its headers, which the broker needs.
  - Revisit only if Safari shows put/match cost on files over ~50 MB. Measure it in the iPhone check.

### 2.3 Authorisation and revocation

This keeps #1930's accepted limit: bytes already authorised for a browser may stay in that browser after revocation, but
they are never served to a game or user who can't load the build's plan now.

- **A hit is served only for a hash in a plan that was fetched with the current session and frame binding.** If the session
  is revoked, the plan fetch fails and nothing is served from cache for that game.
- **Sign-out:** keep shared pack bytes, but delete the ledger rows that tie hashes to private games. Bytes are reachable
  only through an authorised plan, and an unreferenced entry is removed by the next eviction pass.
- **Snapshots, previews and drafts** use the same hash keys. Drafts count toward the "2 newest drafts per game" retention.

### 2.4 Persistence and quota

- **`navigator.storage.persist()`** is asked silently after the first completed play, from the app origin (the SDK's
  `requestPersistence` logic moves here). Its result and `estimate()` ride on the existing `load.done` fields.
  - Chrome never prompts. It grants or silently denies from engagement, install, bookmark and notification permission
    ([web.dev: Persistent storage](https://web.dev/articles/persistent-storage)).
  - Firefox prompts ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)),
    so it is skipped when the permission state is `prompt`.
  - A persistent origin is skipped by LRU eviction under storage pressure (MDN, same page).
- **iOS Safari (WebKit, Safari 17+).** This is the hard part. Source:
  [WebKit, Updates to Storage Policy](https://webkit.org/blog/14403/updates-to-storage-policy/).
  - **Quota.** An origin may use up to 60 % of disk in a browser app and 15 % in apps that embed WebKit. Cross-origin
    frames get about a tenth of their parent's quota, which is one more reason the cache is not in the frame.
  - **Default mode.** Data is best-effort. Eviction deletes whole origins, least recently used first, when over quota or
    under storage pressure.
  - **`persist()`.** WebKit grants it "based on heuristics like whether the website is opened as a Home Screen Web App".
  - **The 7-day rule.** Safari deletes **all script-writable storage** (IndexedDB, LocalStorage, service worker registrations
    and cache) after **7 days of Safari use without user interaction** on the site
    ([WebKit, Full Third-Party Cookie Blocking and More](https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/);
    restated by [MDN](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)).
  - **Home Screen web apps** "are not part of Safari and thus have their own counter of days of use", and WebKit does "not
    expect the first-party in such a web application to have its website data deleted" (same post). They get the
    browser-app quota.
  - **Separate storage.** A Home Screen app keeps its own website data, separate from Safari's, so a phone that plays in
    both downloads twice. This is to be verified on the device (test plan); it is not a documented WebKit statement.
  - **Eviction is all-or-nothing per origin** (MDN). When it happens, the cache and ledger go together, and the next play
    is a clean cold load, never a broken one.
- **So, for Kevin's family:**
  - play from the Home Screen app (the Nov 2 Decision 4, already accepted);
  - Safari use stays correct, and costs one re-download after a week without opening the app.
- **Quota errors.** A `QuotaExceededError` on `put` skips caching that file (it is still served). It also runs one eviction
  pass, then retries once.

### 2.5 Update diff and background prefetch

- **Manifest diff per version:** the hashes in the new build's plan that are missing from `ogm-cas-v1`. There is nothing to
  publish: the plan is the manifest, and the diff happens on the device.
- **After the first play**, the worker prefetches the rest of that build's plan (`stream` phase entries, then other tiers'
  entries the device uses) at idle priority.
  - At most 2 at once, paused while a game is in the foreground and loading.
  - The data comes from the blob route.
- **On app open**, for each game the device played in the last 30 days, the app checks whether the published release
  changed, using the existing game list. If it did, the app fetches the new plan and prefetches only the diff. Games update
  silently and the next tap is instant.
- **Background Fetch / periodic sync** aren't on iOS. Prefetch runs only while the app is open, which is enough because
  updates land while the family is using it.

### 2.6 Offline boot

- The app worker already serves the shell offline. Add the last-played build's `index.html`, plan and bootstrap to an
  `ogm-offline-v1` entry per game. It is refreshed on every online play.
- **Offline, the broker:**
  - serves the stored plan instead of the network;
  - serves only to the last signed-in user;
  - stops after 14 days since that user last went online. A revoked user loses offline play at the next online check.
- The frame binding needs the API, so offline mode is a local binding the broker issues itself, limited to cached builds.
  Write this design in the PR and review it against #1902's threat model.

### 2.7 Size budget and LRU across games

- **Reuse `evict.ts`.** Keep builds played in the last 30 days, the last-played build per game and 2 newest drafts. The
  budget is min(1 GiB, 25 % of the `estimate()` quota), as Kevin accepted on Nov 2.
- **Change one thing:** count each hash once across every build that references it, as `evict.ts` already does. Run under
  the `gm-cache` Web Lock (exclusive for eviction, shared for loads), so a file a running game just matched is never deleted.
- **Ledger:** IndexedDB on the app origin with the same `LedgerBuild` shape. It is written on `load.done` and on prefetch
  completion.

### 2.8 Cache-busting rules

| File | Rule |
|---|---|
| Anything keyed by sha256 | Never busted, never revalidated. A changed file is a new hash. Removed only by eviction |
| `cache-plan.json`, `index.html`, frame bootstrap | `no-cache` + ETag: revalidated on every open (one 304), never served stale online |
| App shell | Unchanged: hashed `/assets/*` immutable, `sw.js` `no-cache`, deploy-keyed `ogm-<BUILD>` cache |
| Cache schema | The name carries the format version (`ogm-cas-v1`). Bump only when the stored format changes, never per build or deploy; a bump deletes the old one on activate |
| Old caches | `ogm-cas-v1` replaces the frame-side `gm-blobs-v1` / `gm-builds-v1`, which the games-host worker already deletes. Nothing to migrate: they can't be read from the app origin |

### 2.9 Fit with the edge cache (the CDN spike)

- **The device key is the hash, whoever served the bytes.** The design works unchanged with no edge, Cloudflare in front of
  the API, or R2.
- **Headers:**
  - The blob route answers `Cache-Control: private, max-age=31536000, immutable` while it is session-gated.
  - If Kevin allows build bytes in R2 (the open question in the CDN spike), add a public R2 address per hash with `public,
    max-age=31536000, immutable`. The broker then fetches misses from the edge. The authorised plan remains the gate,
    because a 256-bit hash is unguessable but not secret once shared, the same exposure the spike weighs.
  - `cache-plan.json` stays `no-cache` at the edge.
- **Bandwidth effect:** the device cache removes repeat downloads, and the edge removes NUC egress for first downloads.
  Together each device fetches each byte once, usually from the edge.

## 3. Test plan

### Automated (Chromium + WebKit, Playwright, `apps/web/e2e/` against the real Blobs dist)

1. **Cold:** open Blobs, play to the title.
   - Every plan file is fetched once: blob-route requests = number of distinct plan hashes used.
   - Record the bytes.
2. **Second load:** reload the page and open Blobs again.
   - Assert zero asset bytes over the network: no `/api/v1/artifacts/(bytes|blob)/` request for any plan path.
   - Allowed: one plan revalidation (304) and `index.html`.
   - Check two ways:
     - broker counters (`fetchedBytes` = 0, `cachedFiles` = plan size, on `load.done`);
     - `performance.getEntriesByType('resource')` filtered to artifact routes.
3. **App restart:** close the browser context with persistent storage kept (Playwright `launchPersistentContext`), relaunch,
   and repeat step 2. Again zero asset bytes.
4. **Update:** publish Blobs v2 with one changed texture and one changed script. Open it. The only blob requests are the
   changed hashes, and the bytes equal their sizes.
5. **Cross-game:** open a second game sharing pack audio. The shared hashes are not fetched.
6. **Old SDK (#2993):** an old build fetches each distinct hash at most once per boot.
7. **Revocation:** revoke the player's access, then reopen. The plan fetch fails and no cached byte reaches the frame.
8. **Sign-out:** the private ledger rows are gone, and an eviction pass removes the bytes only private games used.
9. **Quota:** a stubbed `QuotaExceededError` still boots the game, and eviction runs.
10. **Offline:** open with the network cut. The last-played build boots from cache. A build never played shows the offline
    state.
11. **Integrity:** a corrupted cached entry (bad hash) is refetched, not served.

### On devices

- **iPhone Safari and the Home Screen app.** Use the tailnet preview first, then prod. Record:
  - `persisted` and `estimate()`;
  - cold and warm first-frame time;
  - network bytes (Safari Web Inspector over USB, or the `load.done` numbers in the debug overlay).
- Steps: cold load → kill the app → reopen → warm load with 0 asset bytes. Then publish an update → diff only.
- Re-check after 8 days without opening the app in Safari (expected wipe, clean cold load) and in the Home Screen app
  (expected kept).
- Confirm whether Safari and the Home Screen app share the cache (expected not).
- This takes over the device part of #340 (paused on `hold:kevin-device`). Kevin gets a phone MP4: cold load, then a warm
  load with no bar.

## 4. Order and related work

- **First:** #2937 (frame CSP: files that bypass the transport can't be cached by it) and #2993 (published games boot in
  minutes; it gates the new shell's prod ship and is smaller). This work comes after both. It also turns #2993's duplicate
  fetches into cache hits for old builds.
- **Builds on:** #2499 (transport), #1902 (authenticated opaque frames), #1930 (revocation-safe caching and its accepted
  limit).
- **Related:**
  - #340: device proof, which this design's iPhone check takes over;
  - #3001: trailers off the Netlify proxy;
  - #3003: immutable town and art caching;
  - #2999 and #3000: the traffic sources;
  - the CDN spike (Cloudflare/R2).
