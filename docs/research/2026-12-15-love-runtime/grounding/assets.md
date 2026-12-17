# C. Assets for external games: evidence and classification

Scope: read-only grounding. OGM core `` at `aeb5922e912c` (origin/main, 2026-12-15),
Open Games open-games at `adaedaaf`, the LÖVE game fork `<game fork>` (2 commits, `bb55e1d`).
All paths below are relative to the OGM core unless prefixed.

## TL;DR

- The **standing decision** is D-ASSETS-REFERENCE: game repos reference assets, never carry them. The **mechanism** still
  allows a third lock source, `vendored` (repo bytes), gated to `redistribution: "free"`.
- The **standalone template** (#2697) is stricter than the core mechanism. It accepts `source: "blob"` lock entries only.
- **Upstream-committed assets are already built from the pinned source** for imported games: the recipe build,
  Freeciv's "reviewed game data" and Emscripten `--data`. Nothing forces them into `assets.lock.json`. the LÖVE game's ~6 MB
  can stay in its repo, but this needs a written exception to the "blob references only" rule.
- **Private inputs** like Loki's ROM and mGBA core use `source: "blob"` and are staged from `OGM_BLOB_ROOT` by hash.
  Standalone publish **cannot stage blobs yet**: it passes `blobRoot = null`, and the daemon hook sets `asset_stage_blobs=''`.
  That is #2698's gap.
- **Player-owned data** (OpenRCT2 class) is implemented in host code: OPFS, a MessagePort handoff and no upload.
- **Heavy redistributable assets** have no pipeline today. Research exists (B6: bucket plus hash manifest, no LFS;
  catalogue-cdn: R2 plus an authenticated Worker), but there is **no decision**, and Kevin owns spend. Git LFS and
  submodules are explicitly unsupported by import. The frame CSP blocks direct CDN fetches.

---

## 1. The current asset pipeline, end to end

### 1.1 Decision and lock format

`docs/plans/ogm-v1-build/decisions.md:76-82`, "D-ASSETS-REFERENCE — game repos reference assets, never carry them
(Kevin, 2026-11-02)":
> "A game repo holds code, design, `assets.lock.json` and `CREDITS.md`; it never holds asset bytes. … `gm build assets`
> resolves tier 1/2 entries from the instance's asset library (`OGM_ASSETS_ROOT`) and tier 3 (agent-made or edited)
> entries from the instance's content-addressed blob store (R56) … The commit boundary refuses asset binaries by default.
> Kevin: 'It's fine that the repo is not self-contained.'"
> Why: "Keeps gigabytes and mixed licences out of git so any game repo can be open-sourced at any moment by construction".
> Export: `gm assets export --used|--all` and `gm assets import <zip>` give a clone its bytes.

History: B6 (2026-10-21) said bytes go in a bucket. B11 briefly let "a game's own assets [be] committed to its repo with
a lockfile" (`docs/research/v0.4/B6-asset-storage-cdn.md:15`). D-ASSETS-REFERENCE reversed that again.

Lock schema `packages/contracts/src/assets.ts:270-318`:
- Entry fields: `id` (`t1:`/`t2:` pack ids, `t3:<game>/<name>` own assets), `sha256`, `path`, optional `files[]`,
  `license`, `rights{uses, audience: private|public, redistribution: none|in-build|free, attribution}`, `credit`,
  `meta`, `derived_from`, `set`, `added`.
- `source: z.enum(['library', 'blob', 'vendored'])`: "`library` reads `path` inside the pack's extracted folder under
  `OGM_ASSETS_ROOT`, `blob` reads the instance blob store by `sha256`, `vendored` reads `path` in the repo. Absent on
  older locks, which still hold repo copies."
- Top-level `audience` "Absent means private". A `public` lock "may not hold entries whose rights forbid redistribution".

Resolution is in `packages/gm-cli/src/resolve.ts:28-110`. Vendored bytes are read from the repo cwd. Library bytes come
from `libraryRoot(OGM_ASSETS_ROOT, id)`. Blob bytes come from `blobPath(OGM_BLOB_ROOT, 'sha256:<hash>')`. Every file is
sha256-verified, and the fix hint for a missing blob is "restore the instance blob store (OGM_BLOB_ROOT) from its backup".

Vendoring is still a supported verb. `packages/gm-cli/src/commands/assets/use.ts:134-139` offers `--vendor`: "copy the
files into the repo (only assets whose rights allow free redistribution)".

### 1.2 Host storage (the NUC)

- Asset library: `assets-local/` / `OGM_ASSETS_ROOT`. "Git ignores the folder, because some packs are personal licenses
  and none of the raw files may be committed" (`docs/reference/local-asset-library.md:3`).
- Blob store: `packages/blob-store/src/{fs-store,serve,sign,gc,hash}.ts`. Host env `OGM_BLOB_ROOT`, e.g.
  `/home/<user>/.local/share/ogm/blobs`, backed up via `OGM_BACKUP_TARGET=ssh:<backup-host>:…` (`docs/ops/runbook.md:179,300-301`).
- Layout used by stagers: `<OGM_BLOB_ROOT>/blobs/sha256/<hash>`
  (`open-games:games/house-of-loki/scripts/stage-runtime.mjs:20`).

### 1.3 `gm build assets` and budgets

- `packages/gm-cli/src/commands/build/assets.ts` plus `assets/{plan,image,audio,model,kit,font,cache,manifest,budget}.ts`
  resolve the lock, re-encode per tier (`desktop|mobile|low|mini`) and write a manifest plus `cache-plan.json`.
- Legacy per-tier limits are in `assets/budget.ts:14-21`: `bytes: 2 MiB` boot ("the 2 MiB byte cap is the real mobile
  limit"), `files: 48`, `tris: 300_000`, `gpuTexMB: 100`, `maxTexture: 1024`.
- Portable profile budgets are in `packages/contracts/src/portable-profiles.ts:58-135`:
  - web: `boot: 2 MiB, gpuTextures: 100 MiB`
  - mini: `bundle: 24 MiB, boot: 2 MiB`
  - handheld tiers: `bundle 150 MiB / boot 8 MiB` up to `bundle 300 MiB / boot 16 MiB`
  - deck: `bundle: 1024 MiB, boot: 32 MiB`
  - These are "starting budgets pending device validation".
- These budgets apply only to games built with `gm build assets` (lock-driven manifests). An external game that bundles
  its own data (Emscripten `.data`, a `.love` archive) is not measured by them today.

### 1.4 `gm publish` staging

- `packages/gm-cli/src/commands/publish/index.ts:580-597` calls `stagePublishAssets(game, stagedAssets, assetsRoot,
  standalone ? null : blobRoot, visibility, standalone ? undefined : legacyBlobGrants(game))`. The build then runs with
  `OGM_ASSETS_ROOT=<staged>` and `OGM_BLOB_ROOT=<staged>/blob-store`, offline install, in a worktree.
- `packages/gm-cli/src/publish-assets.ts:125-230`: "Copy only verified, in-game licensed lock entries into the game
  sandbox."
  - Each blob needs a per-game grant whose licence and rights match the lock exactly. Otherwise:
    "blob … has no trusted per-game authorization".
  - Rights refusals: `no-redistribution` outside a private game, and `private-in-public`
    (`packages/gm-cli/src/rules.ts:50-71,139-143`).
  - With no lock, it returns early. A game with no `assets.lock.json` simply builds from source.
- **Standalone gap.** For a standalone (root) game, publish passes `blobRoot = null` and no grants. The daemon hook
  likewise sets `asset_stage_blobs=''` and `--standalone` (`packages/game-repo-template/templates/hooks.sh:668-671`).
  A standalone game with `source: "blob"` entries cannot publish at main today. #2629 assigns this to #2698: "stage only
  licensed inputs from host-owned blob storage through its existing verifier … Public CI and local fixture CI use zero
  private blob credentials" (`docs/research/2629.md:51`).
- API-side gates:
  - `credits.json` must parse as `creditsDocumentSchema`, else `credits_invalid` (`services/api/src/builds/publish.ts:168-169`).
  - Build archive limits are 256 MiB compressed, 512 MiB unpacked and 20,000 entries
    (`services/api/src/builds/untar.ts:13-17`, `packages/contracts/src/game-manifest-fields.ts:7`).

### 1.5 Serving to players

- Everything is served same-host from the NUC. `services/games-host/src/server.ts` serves `/g/:gameId/:buildId/*`
  (published), `/d/:gameId/:buildId/:grant/*` (session-bound drafts and grants), `/p/` previews, `/l/` live, and
  content-addressed `/a/` blobs via `cache-plan.json` (`blob-index.ts`).
- Verified immutable files get `Cache-Control: private, max-age=31536000, immutable` (`server.ts:200-202`).
  Brotli and gzip are negotiated in-process.
- With `OGM_ENFORCE_FRAME_ASSET_AUTH`, "The app fetches game and pack bytes through the session-bound frame endpoints and
  hands them to the sandbox. The API checks the session and entitlement per request" (`docs/ops/runbook.md:540-546`).
- The frame CSP is `img-src blob: data:`, `media-src blob:` and `connect-src blob: data:`
  (`services/games-host/src/frame-bootstrap.ts:151-164`). The runbook says "the games origin's CSP allows
  `connect-src 'self'` only" (`runbook.md:880`).
  - **Consequence:** a game frame cannot fetch from an external CDN or bucket. Any off-NUC hosting must sit behind the
    app or games-host authorization path.
- No CDN is deployed. `docs/research/2026-12-11-catalogue-cdn.md` (thumbnails only) compares four options:
  - Cloudflare proxy: $0. Its caveat is "current `private` responses are not cached".
  - R2 plus an authenticated Worker: $0, or $5 a month on Paid.
  - Cloudflare Images: about $15 a month.
  - S3 plus CloudFront: about $0.04 a month plus $0.50 one-time.
  - Bunny: $1-2 a month.

  Its recommendation: "Keep the no-spend local thumbnail cache for now … evaluate private R2 with an authenticated
  Worker first … Do not enable a public bucket or a shared cache until a design proves every hit is authorized … The CDN
  choice and spending remain Kevin's decision."
- `docs/research/hosted-game-runtime/decisions.md` #5: "Cache only public immutable runtime bytes until a
  protected-content authorization design is explicitly reviewed. Offline protected launch fails closed." This covers the
  runtime/SDK, not game content.

### 1.6 Asset taxonomy

`docs/research/2026-12-11-asset-taxonomy.md` is a catalogue and intake inventory (2,058,224 licence-classified library
assets). It is not relevant to external-game hosting beyond "A licence label alone is not a grant of in-game use" (l.81-82).

---

## 2. How external and imported games handle assets today

### 2.1 Import recipe (`gm games import` / `import-build`)

From `docs/reference/external-game-import.md` and `packages/gm-cli/src/external-import/{recipe,import,sandbox,artifact,checkout-filters,ignored-inputs}.ts`:
- The fork is pinned to a full upstream SHA. `build.install/build` commands run in a `codex sandbox` with **network
  disabled**, a private copy of the checkout and offline caches. `artifact` is the output dir, with a `sha256-tree-v2`
  digest.
- **Upstream-committed assets are built from the pinned source directly.** The recipe has no asset step. Licence
  evidence is listed by hash: "include all license evidence needed for the source and assets" and "`description`:
  source license; check asset licenses separately".
- "**Submodules and checkout filters, including Git LFS, are not supported**: use a self-contained source tree."
  `docs/research/2632.md:71` lists "Multiple locks, submodule, Git LFS …" as a typed blocker.
- No-network sandbox: "install steps cannot download packages while the sandbox is active". A build cannot pull assets
  from a URL. They must be in the tree or staged in beforehand.
- Emscripten: "Use `--data <path>` to preload a build-controlled file or tree at `/game-data` in MEMFS. Stage the
  generated … `engine.data` … with the `.br` sidecars". This is the natural slot for a LÖVE `.love` or data pack.
- Precedent, Freeciv (`docs/reference/shim-freeciv.md:12-15`): "The standalone fork pins and builds the port and stages
  … reviewed game data at relative paths within the game artifact. Verify the corresponding source and licence notices
  … Confirm the menu music's provenance before distributing it or omit the track." Upstream data ships inside the
  artifact, with no lock entries.
- Import job plan #2632 (`docs/research/2632.md:26`), `rights` step: "Record reviewed source and asset paths and SHA-256
  digests, the upstream SHA, distribution scope, credits … Missing or conflicting rights yield `rights_review_required`".
  This is the planned rights record for upstream-committed assets.

### 2.2 House of Loki private inputs

- Lock `open-games:games/house-of-loki/assets.lock.json`: 7 entries, all `source: "blob"`:
  - `t3:house-of-loki/{rom,mgba-core,mgba-js,mgba-wasm}`
  - display `loading-landscape`, `loading-portrait`, `thumbnail`
  - All carry `license: "LicenseRef-family-permission"`, `audience: "private"`, `redistribution: "in-build"` and
- `source.json` hash-pins every file of the **private source handoff** (Butano BMPs, MP3, aseprite…). These are not
  committed. `scripts/build-rom.sh` refuses unless `HOUSE_OF_LOKI_SOURCE` matches exactly, and the output ROM is then
  stored as a blob.
- `scripts/stage-runtime.mjs:9-25`:
  - It requires `OGM_BLOB_ROOT`.
  - It reads `blobs/sha256/<hash>`, verifies the sha256 ("Corrupt blob") and writes to `public/<path>`.
  - The core-SDK equivalent is `stageMgbaRuntime({ blobs: { root: process.env.OGM_BLOB_ROOT, ids: ['t3:<slug>/rom', …] } })`
    (`docs/reference/shim-mgba.md:31-38`, `packages/sdk/src/shim-mgba/stage.ts:13,48-52`).
- Generic Node contract `packages/sdk/src/shim-core/stage.ts`: `ShimStageV1.stage(config, {upstreamVersion,
  inputs:[{path,sha256}]}) → {outputs}`. This is the reusable verifier seam for both upstream files and blobs.
- #2629 migration: "Host stages the private bootstrap inputs" and "Keep worker checkouts on fixture assets when private
  inputs are unavailable" (`docs/research/2629.md:51,56`). The standalone template "provides a no-private-data fixture
  build for GitHub, and lets the host explicitly stage authorized `source: "blob"` entries for the release proof" (l.43).

### 2.3 Standalone template rules (#2697, `packages/game-repo-template`)

- `src/repo.ts:133-135`: `if (loose) throw new Error(`${id}: a standalone game records licensed assets as blob references`)`.
  Any `vendored` or `library` entry is refused at generation time.
- `src/repo.ts:114-117,136-141`: `PRIVATE_VALUE` refuses host paths, signed or credentialed URLs, tokens and unknown
  lock fields ("The lock is committed, so no string in it names a host path, carries a signed or credentialed URL, or is
  a token").
- `templates/standalone/AGENTS.md:19`: "`assets.lock.json` holds blob references only. Never commit licensed bytes,
  keys or `.aiur/config`."
- `templates/standalone/RIGHTS.md`: "Licensed assets are referenced by hash in `assets.lock.json` and are not part of
  this repository."
- `templates/standalone/scripts/stage.ts`: a `ShimStageV1` that copies `source.json`-pinned files under `upstream/` into
  `generated/` only if every sha256 matches. **This is a ready mechanism for hash-pinned upstream-committed content.**

---

## 3. Rules that would forbid or complicate committed binary assets

| Rule | Where | Applies to standalone external repo? |
| --- | --- | --- |
| "Assets stay in the instance asset library: games commit `assets.lock.json` references instead of binary asset files"; historic `review/` trees read-only, CI rejects new files | `open-games:README.md:34-38` | **No.** This is Open Games monorepo policy and CI. It stops applying once Loki leaves; the LÖVE game never enters. |
| D-ASSETS-REFERENCE "never holds asset bytes" | decisions.md:76 | Written for OGM-authored games. Its rationale ("open-sourced at any moment") does not fit forks whose upstream already publishes the bytes. **Needs an explicit exception or decision.** |
| Template generation refuses non-blob entries; AGENTS.md "blob references only" | `repo.ts:134-135`, `standalone/AGENTS.md:19` | **Yes**, if the LÖVE game is generated or overlaid from the template. It only polices `assets.lock.json` contents; it does not scan the tree. the LÖVE game with no lock entries passes, but the AGENTS.md wording would mislead the daemon agent. |
| Commit boundary `vendoredRule`: "a file under `assets/`, or any binary over 32 KiB, must match a vendored lock entry whose rights allow free redistribution" | `services/commit/src/boundary/rules/vendored.ts:5-13,49-74` | **Yes, on PR diffs.** `game-folder.ts:19`: "A standalone game owns its whole repository; the other rules still guard secrets, size and rights there". Untouched upstream files pass. An agent PR that edits or adds a PNG/OGG over 32 KiB (the LÖVE game has 6, e.g. `game/oga/town.ogg` 1.6 MB, `game/logo.png` 1.3 MB), or anything under `assets/`, is refused unless a `vendored` lock entry with `redistribution: "free"` matches its sha. |
| Commit boundary `sizeRule`: 25 MiB per file; 200 MiB per PR; binaries must use extensions glb/gltf/bin/png/webp/ktx2/mp3/ogg/wav/json/ico/woff2/efk; no source maps in public repos | `services/commit/src/boundary/rules/size.ts:5-50` | **Yes.** the LÖVE game uses png/ogg/lua, so it is fine. `.ttf`, `.love`, `.bmp`, `.gif` and `.aseprite` would be refused as binaries. |
| Import build: no LFS, no submodules, no network | `external-game-import.md` | **Yes.** Assets must be plain tracked files or pre-staged. |
| GitHub: warn at 50 MiB, block at 100 MiB, repo guidance under 1 GB (strongly under 5 GB) | `docs/research/v0.4/B6-asset-storage-cdn.md:60` | Yes (platform). |

Net effect for the LÖVE game:
- Its 5.9 MB is 40 PNG (1.78 MiB), 7 OGG (2.42 MiB) and 82 Lua (1.28 MiB, map data included); `.git` is 4.6 MB.
- It can be built straight from the repo.
- The friction points are (a) the boundary rule on edited binaries over 32 KiB and (b) template wording.

---

## 4. Heavier-hosting options already researched

| Option | Source | Recorded facts and limits | Decision |
| --- | --- | --- | --- |
| Plain Git | B6 §options | "10 games: Workable (~1 GB)"; "1,000 games: Infeasible: history never shrinks"; erasure "Requires rewriting history; forks and clones keep it" | Superseded by D-ASSETS-REFERENCE for OGM games |
| Git LFS | B6:17,58-62 | "Do not use Git LFS." Free tier is 10 GiB storage and 10 GiB/month bandwidth; "A $0 budget blocks LFS"; "Forking and pulling … counts against the parent repository's bandwidth" | Rejected; import treats it as unsupported or a blocker |
| GitHub Release assets | B6:63 | "GitHub Release assets have no limit on total size or bandwidth" | **No decision and no tooling.** The import sandbox has no network, so release assets would need host-side pre-fetch and hash pinning. |
| S3-compatible bucket plus hash manifest ("hybrid C") | B6:17,99-106 | R2 $0.015/GB-mo ($0.0185 from 2027-01-01), free egress, 10 GB free; "`r2.dev` … development only" | V1: "Railway bucket (D1) and no CDN in V1" (B6:11). In practice it became the NUC filesystem blob store (R56). |
| CDN for thumbnails | catalogue-cdn.md | Table in §1.5 | "remain Kevin's decision"; no account, key or bucket created |
| Host blob store (`source: "blob"`) | resolve.ts, publish-assets.ts | Content-addressed, backed up, per-game rights grants | **The working mechanism** for private or heavy t3 inputs (Loki) |
| Player-owned data | `docs/research/2026-12-10-external-games-owned-data-loading.md`; **implemented** in `docs/reference/owned-game-data.md`, `packages/host/src/owned-data.ts` | App-origin OPFS keyed by account and pack, delivered over a dedicated MessagePort. Limits: "up to 10,000 files, 4 GiB per file, and 8 GiB in total". "import never uploads the files". "No server copy in the first version … Kevin can reopen it". The JSON bridge caps at 262,144 bytes. | Implemented for RCT2 data. "OpenRCT2 playback still needs a reviewed adapter and build." |
| Emscripten preload `.data` in artifact | external-game-import.md | Brotli sidecars. Bounded by the artifact limit of 256 MiB compressed and 512 MiB unpacked. | In use (WASM family) |

Owned-data rule (research §3): proprietary data must never be committed, bundled, hosted, cached on a server, mirrored
or shared. "This also covers the shim repo, the blob store, `assets-local/`, CI fixtures, test captures and review media."
`external-game-import.md` "Games that require player-owned files" says the same.

---

## 5. Proposed classification (what exists vs the gap)

### (a) Small, licensed, committed upstream → build from the pinned repo

Example: the LÖVE game, about 6 MB of CC0, CC-BY, ODbL and CDLA-Permissive-2.0 material, credits in `game/*/CREDITS.txt`,
`game/ART-CREDITS.md` and `game/MAP-DATA.txt`.

**Exists:**
- The recipe builds from the pinned SHA and hashes licence evidence files.
- The Freeciv precedent ships "reviewed game data … within the game artifact".
- Emscripten `--data` and `engine.data` with Brotli.
- `source.json` hash-pins plus the template `scripts/stage.ts` (`ShimStageV1`).
- Publish with no lock just builds.
- #2632's `rights` step plans "reviewed source and asset paths and SHA-256 digests".

**Gaps:**
1. A written decision that **upstream-provenance bytes may stay in an external game's repo**, scoped to standalone
   external repos with a reviewed rights record. This narrows D-ASSETS-REFERENCE and does not repeal it.
2. Template and AGENTS.md wording. "blob references only" must allow "upstream files pinned in `source.json`". Do not
   add `vendored`/`t3` entries per file; reuse `source.json` hashes plus licence evidence, so as not to duplicate the
   lock.
3. The commit boundary `vendoredRule` will refuse agent edits to binaries over 32 KiB.
   - Options: let it read `source.json`-pinned upstream paths as allowed provenance, or have edits register a
     `vendored` entry (`redistribution: "free"`, which fits CC0, CC-BY and ODbL).
   - Either way, this must be decided before the daemon edits art.
4. Credits: publish needs a valid `credits.json` (`creditsDocumentSchema`). the LÖVE game's TXT credits must be converted or
   generated by the adapter build.
5. Size budgets: nothing measures a bundled `.love`/`.data` against the web `boot: 2 MiB`. the LÖVE game's ~4 MiB of media
   will load as one boot payload unless split.
   - Use the startup hold (`beginWasmStartup`, up to 2 min) and accept it, or set a per-external-game budget.
6. Privacy inside "redistributable":
     builds."
   - So the repo and builds must stay `audience: private`. A future public build needs a sanitising build step. This is
     a rights-record field, not a hosting issue.
   - ODbL needs attribution and share-alike notices to travel with the artifact (credits).
7. `MAP-DATA.txt` cites `data/*.osm.gz`, `*.geojsonl.gz` and `import-building-footprints.py`, which are not in this
   fork ("original repository's build archives are not included"). This is fine for build-from-repo, but record it in
   the rights review because ODbL may require offering the derived database.

### (b) Heavy but redistributable → ingest into the host blob store by hash at import; serve through the existing path

Examples: large music packs, big texture or map archives, upstream release zips; anything over 25 MiB per file, or that
would bloat the repo past about 1 GB.

**Exists:**
- `source: "blob"` lock entries.
- Per-game rights grants with exact match (`publish-assets.ts:147-161`).
- `ShimStageV1` / `stageMgbaRuntime`-style verified staging.
- `/a/` content-addressed immutable serving.
- Backup via `OGM_BACKUP_TARGET`.
- `gm assets import` "verifies every reported hash and adds files to `OGM_ASSETS_ROOT` and `OGM_BLOB_ROOT`"
  (`docs/reference/cli.md:1153`).

**Gaps:**
1. **Standalone blob staging (#2698).** Publish passes `blobRoot=null` and the hook passes `asset_stage_blobs=''`.
   Loki needs this anyway, so build it once and share it.
2. A **pre-sandbox fetch step**: download an upstream GitHub Release asset or URL, verify its sha256 against the recipe
   or rights record, put it into the blob store and write the lock entry. Today this is operator-manual. It belongs in
   the #2632 import job on the Executor host, never in the network-less build.
3. `PRIVATE_VALUE` forbids URLs with query strings or credentials in the lock. The **source URL** should live in the
   rights record or recipe, not in the lock.
4. Off-NUC delivery (R2 or a CDN) is undecided. The frame CSP (`connect-src blob: data:`) means any bucket must be read
   by the app or games-host behind session checks. Defer this until the home uplink is measured to be the bottleneck,
   per catalogue-cdn.md. It is Kevin's spend decision.
5. Artifact ceiling: 256 MiB compressed and 512 MiB unpacked per build. Bigger games need lazy packs outside the
   artifact. Only player-owned data has a streaming port today.

### (c) Private or unredistributable → host blob (family permission) or player upload (proprietary)

**(c1) Private but licensed to this instance** (Loki ROM and core: `LicenseRef-family-permission`, `audience: private`,
`redistribution: in-build`).
- **Exists:** blob lock entries, hash-verified staging, `audience`/visibility rights refusals, fixture-only public CI
  (Open Games ci.yml: "The hosted runner has no private asset library or blob store", `BLOBS_CHECKOUT_ONLY: '1'`), and
  the #2629 filter-repo plan with a "private history audit for unwanted blobs".
- **Gaps:** #2698 standalone blob staging (same as b1); a fixture-asset path in the standalone template CI; and
  per-game blob grants for standalone games (today `legacyBlobGrants` derives grants from the game's own lock only for
  monorepo games).

**(c2) Proprietary, player must own** (RCT2, Diablo).
- **Exists (implemented):** OPFS store, `ownedData` manifest declaration, `OwnedDataFrameLaunch` with an adapter
  integrity pin, a MessagePort handoff, and no upload.
- **Gaps:** an adapter per game; cross-device is "No; device-only" (open question 2); Kevin's licence decisions
  (DevilutionX SUL blocks commercial use).
- Not relevant to the LÖVE game or Loki.

### Recommendation for the spike

Treat the LÖVE game as (a):
- Keep its assets in its repo.
- Build a `.love`/`.data` from the pinned commit in the artifact.
- Record the rights in the import rights record or `source.json`, plus `credits.json`.
- Add **no** blob, CDN or new lock source.

The only shared work that also serves Loki is #2698 (standalone blob staging). Raise two small decisions for Kevin:
1. Narrow D-ASSETS-REFERENCE for upstream-provenance bytes in standalone external repos.
2. How the commit boundary treats edits to upstream-committed binaries.

Leave (b)'s fetch-to-blob step and any CDN as a documented future ticket, triggered by the first game that exceeds the
repo or file limits.
