# Asset versioning and device cache: audit (2026-12-14)

Kevin 12-14: "device caching should tie into a robust version control manifest where anytime an asset changes, that gets
pinned to the version major, minor, or patch, so that games know by switching to a different version of the game which
individual assets they need to download that they don't already have based on their current version of the game that
they have stored in local storage. … I did specify all of this a long time ago in the upfront documentation, and I asked
for several tickets to confirm that this is how it works after slow loads kept occurring."

Read only. Code is `origin/main` at `d1a819485` (2026-12-14 15:12 PT). Companion design for the cache itself:
`docs/research/2026-12-14-asset-cache.md` (the basis of core #3009).

## 1. What Kevin specified, and when

He did specify it. There are three layers of spec, all written before any game shipped.

| Date | Source | Exact words |
|---|---|---|
| 2026-10-29 | `docs/architecture/architecture-scope.html:379-380` (Kevin 2026-10-29; added in 7652530c9) | "Every build gets a version number people can read, like v1.12.5 (major.minor.patch) … Minor goes up by one for each build the voice agent makes … Patch counts the edits made by hand in the editor since the last voice build … Major … goes up on a deliberate publish (the first publish is 1.0.0)" |
| 2026-10-31 | `docs/plans/ogm-v1-build/requirements.md:110` (a19c46a8b) | "R91. Version numbers follow Kevin's counter scheme (major per publish, minor per agent build, patch per hand edit), derived, with `saveSchemaVersion` as the only compatibility signal." |
| 2026-11-02 | `docs/research/client-asset-cache-2026-11-02.md:3-7` (56b50c55b) | "add tickets for caching client side so first game has loading screens and subsequent ones load fast. consider game versions as assets will never differ in the same version. but only need to load new assets for new versions. i expect most assets and cache should be able to persist over time for a given game, or even assets reused between games. game version logs should contain all info necessary for intelligent cache and unloading/deleting cache that's not used anymore." |
| 2026-11-02 | `docs/plans/2026-11-02-architecture-handoff.md:132-144, 260` (ef849601a) | "Ensure a package version resolves to a stable set of assets." Left open: "Manifest structure, stable references, retention of old asset versions, and storage/caching details". |
| 2026-11-02 | `docs/plans/ogm-v1-build/decisions.md:93` | "Asset packs are versioned dependencies resolving to stable asset sets (adding wizards = new pack version; games opt in by updating)." |

The 11-02 spike turned his ask into a design that he accepted in full (all five recommendations, recorded on core #340):

- `client-asset-cache-2026-11-02.md:80`: "A cached *version* is a build." Versions map to builds, and builds are immutable.
- `:90-126`: "**The version log** is two layers, both immutable": the release row (version, `buildId`, predecessor) and
  a per-build `cache-plan.json` listing every file's sha256, bytes, kind, tiers and load phase, plus a `lineage`
  (`previousBuildId`, `added`, `removed`, `addedBytes`) filled in by the publisher.
- `:17`: "The SDK's loader … diffs the plan against CacheStorage (`gm-blobs-v1`), fetches only the missing `ready`
  hashes".
- `:20`: a client ledger in IndexedDB "records each played build and its hashes"; an eviction planner deletes every
  unreferenced hash.

Later, Kevin's own messages (private `request-audit-messages.jsonl`, lines 64, 147, 289, 298) repeat the same ask: 11-16
"logo and thumbnail image loads slow", 11-18 "Make sure that is all cached locally", 11-20 "still very slow to load even
30 seconds after already loading it", 11-20 "new builds should not throw away old unrelated cache". His 12-03 pick on the
#340 card (`pr-look-core-340`): "tbh seems the same slow, you run with a timer". The private voice-decision files
(11-26, 11-27, 12-07) and the 11-29 handoff say nothing about caching.

**One difference from his 12-14 wording.** The spec keys the cache by content hash, and versions map to builds. It never
says "each asset records the version that last changed it". The hash makes that pin implicit: an asset whose bytes did
not change keeps its hash, so a diff by hash finds exactly what he describes. An explicit per-asset version field
(`since`) is new in his 12-14 words, and it is cheap to add (section 5).

## 2. Tickets that asked for it, or to confirm it

All in `its-everdred/open-game-maker` (core).

| Ticket | State | What it asked | PR | Does main do it today? |
|---|---|---|---|---|
| Cache plan contract and content-addressed output (#333) | closed 11-02 | `cache-plan.json` with sha256 per file, `/a/<sha256>` names | #349 | **Yes.** `packages/contracts/src/assets.ts:94-119` (`cachePlanSchema`), written by `gm build assets` |
| Games host serves `/a/<sha256>` and the cache worker (#334) | closed 11-02 | shared blob URLs, worker script | #347 | Server side yes (`services/games-host/src/server.ts:200-202`, `immutable` for verified hashes). The new shell does not fetch from it directly (see #2499 below) |
| Publisher moves blobs into `_a/`, completes the plan with lineage (#335) | closed 11-03 | the "version log" | #379 | **Written, never read.** `services/api/src/builds/cache-plan.ts:117-124, 400-417` computes `lineage`; no code on main reads `.lineage` |
| Cache worker, templates register it (#336) | closed 11-03 | cache-first reads of `/a/*` and builds | #378 | **Delivered, later removed.** Templates registered `/game-cache.js` from c97106549 (11-02) until 2bc449522 (11-23, "Serve local games with prod CSP") removed it. `registerGameCache` (`packages/host/src/sw/register.ts`) has no caller; `game-cache.ts` now serves only offline-pinned exports |
| SDK plan-driven preload, ledger, `load.*` (#337) | closed 11-03 | diff the plan against `gm-blobs-v1`, fetch only missing | #383 | **Code present, switched off.** `packages/sdk/src/assets/cache.ts:125-143`: in the authenticated frame (d34a0ba5b, 12-11) the warm-up is skipped and nothing is stored, because the opaque frame cannot use Cache Storage or IndexedDB |
| Play screen loading layer and load event (#338) | closed 11-03 | progress bar, `game-load` event | #389 | Yes for the bar |
| Eviction planner (#339) | closed 11-03 | delete unreferenced hashes | #387 | **Inert.** `packages/sdk/src/assets/evict.ts` runs in the frame, which holds no cache |
| Device proof: second load fast on iPad and Android (#340) | **open**, paused, `hold:kevin-device` | e2e: cold → hit → publish v2 changing one model (only that fetched) → second game sharing music (not fetched) → rollback (hits); phone numbers and MP4 | #1750, #1769 (neither closes it) | **Never proven.** The e2e was not written. Kevin's 12-03 verdict: "seems the same slow" |
| Phone performance gate (#1409) | closed 12-02 | first and second load budgets in the deploy hook | #1769 | Measures loads, but its own PR says "The automated browser run blocks service workers … Its warm result therefore excludes service-worker caching … No production timing is claimed here." |
| Restore revocation-safe client asset caching (#1747) | closed 12-09 as delivered by #1930 | a cache scheme that keeps #1466's revocation rules, "with tests for role changes, release changes, shared assets, and warm loads", coordinated with #340 | none of its own | **Partly.** See #1930 |
| Game page slow on prod, game files never cached (#1930) | closed 12-04 | cache game files | #1954 | Gave warm reloads of the **same build in the same session** through the HTTP cache (deterministic grant URL `/d/<game>/<build>/<grant>/…`). Not shared across builds, games or sessions. Undone for the new shell by #2499 |
| SDK cache crashes in opaque frames (#1565) | closed 11-30 | stop the Locks API crash | #1670 | Yes (cache made optional) |
| Bounded frame asset transport (PR #2499) | merged 12-14 09:34Z | move game bytes through an app-side broker | — | Broker fetches with `cache: 'no-store'` (`packages/host/src/asset-broker.ts:308-311`); API byte route answers `Cache-Control: no-store` (`services/api/src/artifacts/artifact-bytes.ts:125`) |
| Published games boot for minutes in the authenticated frame (#2993) | open | slow boots after #2499 | #2994 merged | open |
| Game assets download once per device (#3009) | open, `agent:todo` | persistent content-addressed cache on the app origin | — | not started |

Games-list image tickets (#907, #1069, #1081, #1082, #1312) are about logos and thumbnails, not game assets; left out.

### Closed as done while the behaviour was missing

Stated from the record; the reasons were real constraints, not carelessness.

- **#1747 (closed 12-09).** The closing comment says the scheme "landed with #1930 (PR #1954)". #1954 keys the cache by
  a per-session, per-build grant URL, so it covers a warm reload of the same build. The ticket also asked for "shared
  assets" and "release changes", and #340 (which #1747 was to unblock) asks for partial update, cross-game and rollback
  hits. Those were not built or tested. Closing #1747 let #340 wait only on Kevin's devices, though the cache side was
  still missing.
- **#1409 (closed 12-02).** Its PR excludes service-worker caching from the warm measurement and claims no production
  timing, so it does not confirm a fast second load.
- **#336, #337, #339 (closed 11-03).** These were delivered and worked when closed, then lost: template registration
  removed 11-23 (2bc449522), shared caches retired 11-27 for revocation (11f64d89f, PR #1473 for #1466), the SDK cache
  disabled in the authenticated frame 12-11 (d34a0ba5b), and the HTTP-cache path replaced by `no-store` 12-14 (#2499).
  None of those changes reopened #340 or added a regression test that a second load fetches nothing, which is why each
  loss went unseen.
- **#335 (closed 11-03).** The lineage it writes has never had a reader; the #340 e2e that would have used it was never
  written.

## 3. The code on main today

**How a build lists its assets.** Two files per build, both under `/g/<game>/<build>/assets/`:

- `manifest.json` (`AssetManifest`, `packages/contracts/src/assets.ts`): logical asset id → tiered file names, bytes,
  licence. No version field per asset.
- `cache-plan.json` (`cachePlanSchema`, `assets.ts:94-119`; JSON schema `packages/contracts/schemas/cache-plan.v1.json`):
  every file's `sha256`, `url`, `bytes`, `kind`, `phase`, `tiers`; `gameId`, `buildId`, `sdkVersion`, `totals`; optional
  `lineage {previousBuildId, added[], removed[], addedBytes}`. Filled by `completeBuildCache` in
  `services/api/src/builds/cache-plan.ts:70-129` (`lineageFor` at 400-417), called from
  `services/api/src/builds/publish.ts:194-203` with the previous build of the branch. **No version string, and no
  per-entry "since".**

**How a game is versioned.** `packages/design-log/src/version.ts:14-18` `deriveVersion` returns
`publishCount.buildsSinceFork.txSinceLatestBuild`, which is Kevin's R91 scheme. In practice:

- A release is always `N.0.0`: `reserveReleaseVersion` (`services/api/src/releases/tag-reservations.ts:19-37`) passes
  `buildsSinceFork: 0, txSinceLatestBuild: 0`. It is stored on the `releases` row (`packages/db/src/schema/releases.ts:84`)
  and tagged `<slug>/v<version>` in git (`releases/service.ts:370`).
- A build has no stored version. The `builds` table has `sdkVersion` and `saveSchemaVersion` only; a branch's
  `N.M.P` is computed live (`services/api/src/branches/version-counts.ts`, `versionFor`).
- Nothing ties an asset to a version. Version and cache plan meet only through `release.buildId`.

**How bytes are served.**

- Games host (`services/games-host/src/server.ts:200-202`): `private, max-age=31536000, immutable` for files whose hash
  verifies, `no-store` otherwise.
- App API byte routes used by the new shell (`services/api/src/artifacts/artifact-bytes.ts:120-128`):
  `Cache-Control: no-store`, `Content-Disposition: attachment`. Paths are build-scoped
  (`/api/v1/artifacts/bytes/<game>/<build>/<path>`, also `preview-bytes` and `live-bytes`), not hash-scoped
  (`packages/host/src/asset-broker.ts:135-138`).

**How the client fetches.** `serveAssetPort` in `packages/host/src/asset-broker.ts:88` answers the opaque frame's
requests, 4 in flight (`MAX_ACTIVE`, line 2), each `fetch(..., { cache: 'no-store' })` (lines 308-311, 325-328). The SDK
loader (`packages/sdk/src/assets/loader.ts:237-249`) reads `cache-plan.json` for hashes and sizes; `prepare`
(`packages/sdk/src/assets/cache.ts:119-187`) skips the ready-phase warm-up in the authenticated frame (lines 125-143).

**What the device stores.**

- App service worker `apps/web/public/sw.js` (registered by `apps/web/src/app/sw-register.ts`): `ogm-assets` holds the
  app's own `/town` and `/art`; every `/api/` request passes through (line 33), so no game byte is stored.
- SDK Cache Storage `gm-blobs-v1` and IndexedDB `gm-cache` ledger (`LedgerBuild`, `cache.ts:16, 38`): exist in code, but
  run inside the opaque frame, where they are unavailable.
- Games-origin worker `packages/host/src/sw/game-cache.ts`: only offline-pinned exports (`gm:pin-game`); not registered by
  any game.
- OPFS: unused.
- Net: **a published game in the new shell keeps nothing on the device**, and the app has no record of which version of
  a game it last loaded.

## 4. Gap table

| Spec requirement | What exists | Evidence | Gap |
|---|---|---|---|
| Readable major.minor.patch per build (Kevin 10-29, R91) | `deriveVersion` implements it; releases get `N.0.0`; branches compute `N.M.P` live | `version.ts:14-18`, `tag-reservations.ts:19-21`, `version-counts.ts` | Builds don't store their version; a release never has minor/patch |
| "Assets will never differ in the same version" | Builds are immutable; a release points at one build | `cache-plan.ts`, `releases.buildId` | Holds |
| A version log with every file's identity | `cache-plan.json` with sha256 per file | `assets.ts:94-119` | No version field in the plan; no per-asset "version that last changed it" (Kevin 12-14) |
| Know what changed between versions | `lineage` (added/removed vs the previous build of the branch) | `cache-plan.ts:400-417` | One step back only; not between any two versions; **no reader** |
| Device remembers which version it has | `gm-cache` ledger in the SDK | `cache.ts:38` | Runs in the opaque frame, so writes nothing; no app-origin record |
| Switching versions downloads only what's missing | SDK `prepare` diff against `gm-blobs-v1` | `cache.ts:119-187` | Skipped in the authenticated frame; the broker fetches everything `no-store` |
| Assets persist over time and are shared between games | games host dedupes `_a/` on the server | `server.ts:200-202` | Nothing persists on the device in the new shell; API bytes are build-scoped and `no-store` |
| Version logs drive unloading unused cache | `evict.ts` (30 days, last build per game, 2 drafts, min(1 GiB, 25 % quota)) | `evict.ts:5-8, 124` | Inert: no cache to evict |
| Proof of a fast second load on Kevin's devices | QA phone-performance hook | PR #1769 | Excludes caching by design; #340 open; Kevin 12-03 "seems the same slow" |

## 5. Does #3009 cover Kevin's 12-14 ask?

Mostly in mechanism, not in what it promises. #3009 keys the device cache by sha256 on the app origin, defines "Diff =
the new plan's hashes missing from the cache", and tests an update that changes one texture and one script. That gives
"download only what you don't have" for **forward updates**.

It does not cover:

1. **Version in the manifest.** The plan carries `buildId` only. Kevin wants each version's manifest to say which version
   each asset was last changed in.
2. **The device's stored version.** No acceptance says the app records, per game, which version (and hash set) it has.
3. **Switching to any version.** Only "Blobs v2" (forward by one) is tested. Rollback, an older release, a branch build
   or a jump of several versions are not, and #340's rollback-hit step is not carried over.
4. **Diff from the stored version to the target.** The update size should be known from the two manifests before any
   byte moves (the bar's denominator), not discovered by probing the cache.
5. **Lineage reader.** The publisher's `lineage` still has no reader; either use it or drop it.
6. **Release versions.** Every release is `N.0.0`; minor and patch only exist live on branches, so "pinned to major,
   minor or patch" has nothing to pin to until builds store their version.

The corrected acceptance below is posted on #3009 as a comment.

### Added acceptance for #3009 (version manifest)

- [ ] **Version on every build.** Each build stores its R91 version (`major.minor.patch`) when it is made, and
  `cache-plan.json` carries it (`version`). Releases keep the build's version instead of a new `N.0.0`, or the two are
  reconciled in this PR with Kevin's R91 rule stated.
- [ ] **Per-asset pin.** Every plan entry carries `since`: the version in which its bytes (sha256) last changed. The
  publisher copies `since` from the previous plan when the hash is unchanged and sets the current version when it is new.
  Test: three builds where an asset changes in the second only; its `since` reads v2 in builds 2 and 3.
- [ ] **Stored version per game.** The app origin records, per game and user, the installed version and its hash set
  (the ledger, moved out of the frame). Sign-out clears private rows (as #3009 says).
- [ ] **Diff before download.** Opening version B with A installed computes `B.hashes − cached hashes` from the two
  manifests, and the bar's total equals the sum of those bytes before the first fetch.
- [ ] **Switch in every direction.** Playwright, Chromium and WebKit, on one persistent context: v1 cold → v1 warm (0
  bytes) → v2 with one changed texture (only that hash fetched, bytes equal its size) → roll back to v1 (0 bytes while v1
  is retained) → a branch build that changed one script (only that hash) → v3 after v1's unique hashes were evicted (only
  those refetched). Assert from `load.done` and `performance` resource entries.
- [ ] **Lineage.** Either the client uses `lineage.added` for the one-step update size and the test checks it equals the
  manifest diff, or `lineage` is removed from the plan.
- [ ] **Regression guard.** The deploy QA hook runs the warm-load check on the tailnet preview after every web deploy and
  fails on any asset byte fetched on a warm load of an unchanged release, so a later change that drops the cache
  (as 11-23, 11-27, 12-11 and 12-14 did) is caught the same day.

## 6. Summary

- Spec: Kevin set `major.minor.patch` versions on 10-29 (R91) and on 11-02 asked that assets never differ within a version, that only new assets load for new versions, and that version logs drive the cache and its cleanup.
- Exists: content hashes per build (`cache-plan.json`), server-side dedupe, the R91 version function, and a publisher lineage nobody reads.
- Gaps: no version per build or per asset in any manifest, nothing stored on the device in the new shell (`no-store` everywhere), no stored-version record, no version-to-version diff.
- Claimed: #333–#339 closed 11-03 (delivered, then lost on 11-23, 11-27, 12-11 and 12-14); #1747 closed 12-09 and #1409 closed 12-02 without the shared or warm cache being in place.
- #340, the only proof ticket, is still open, and Kevin's 12-03 check said it was "the same slow".
- #3009 covers the hash-keyed device cache and forward updates; the comment adds version-in-manifest, per-asset `since`, the stored version, any-direction switches and a regression guard.
