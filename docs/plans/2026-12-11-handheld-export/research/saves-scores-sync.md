# Handheld export: local scores, saves and sync

**Research, 2026-12-11. Nothing here is built or filed.** Covers Kevin's ask: "a way to locally store high scores in
games and then re-import them back into OGM", offline first, and when the device has internet "it should work
seamlessly to access and sync games". Targets: Miyoo Mini Flip (MVP; Linux ARM, SD card, Wi-Fi usually off, a small
native runtime, likely QuickJS + SDL, no browser) and Steam Deck (a Chromium shell).

## 0. Summary

1. **One data folder per device, one append-only `scores.jsonl` per game, one file per save slot.** Every record has
   a device id, a per-device monotonic `seq`, game id + release + build, a local player profile, wall time marked
   trusted or not, and an Ed25519 signature. The record id is `<deviceId>:<seq>`, so every import path is idempotent.
2. **Three ways home, one server routine.** Wi-Fi sync (automatic), drag the SD card's sync file into the OGM app
   (no network on the device), and a QR code on the device screen that a phone scans (no Wi-Fi, no card reader). All
   three end in the same `ingestDeviceRecords()` call. Wi-Fi is the default; file import is the reliable fallback; QR
   is the delightful extra for a single new best.
3. **Scores merge, saves descend.** Scores are a grow-only set (union by record id; the board shows max or min per
   board). Saves are not last-writer-wins by clock (the Miyoo has no trustworthy clock, and per-device counters are
   not comparable across devices): a device save carries the server revision it descended from. Same head:
   fast-forward through the existing `putSaveRevision`. Different head: keep both, offered as a "Copy from Miyoo".
4. **Anti-tamper is "signed and flagged", not "proven".** The device generates its key on first boot; pairing binds
   the public key to an OGM account. The server verifies signatures and flags (never rejects) unsigned, bad-signature
   or implausible scores, hiding them from shared boards until the game's owner approves them. A key on an SD card can
   be read by anyone holding the card; for a family app that is enough: it stops hand-edited JSON and spoofed devices.
5. **Pairing: a claim token in the export bundle first, RFC 8628 device code as the fallback.** The person exporting is
   already signed in, so the bundle can carry a single-use claim token: zero typing on a d-pad. Public or shared
   exports, expired tokens and the Steam Deck use the device code flow with a QR of `verification_uri_complete`.
6. **SDK seam already exists: the host.** Games never touch storage; they call `HostApi` and the host persists
   (`save.write` over the bridge). Add `host.scores` (submit + query) next to `host.events`; the web host posts to a
   new `/games/:gameId/scores` route, the device host appends to `scores.jsonl`. Game code is identical everywhere.

Note on families: the `families` and `family_members` tables were dropped on 2026-12-10
(`packages/db/migrations/20261210041448_drop_families.sql`; Kevin 2026-12-09, quoted in
`services/api/src/auth/principal.ts`: "player, maker, admin; no families"). So a device pairs to **one OGM account**
(normally the parent who exported), and the child players are **device profiles** under it, not accounts.

## 1. What OGM has today

| Area | Path | What it does | Reuse for handhelds |
| --- | --- | --- | --- |
| Game save contract | `packages/contracts/src/game.ts` (`SaveData`, `GameInstance.serialize/restore/canSaveNow`, `HostApi`, manifest `saves`, `saveSchema`, `migratesFrom`) | Games never write storage; the host pulls `serialize()` | The native runtime implements the same host side |
| SDK save machine | `packages/sdk/src/saves/machine.ts` | Decides when to save (pause, checkpoint, hidden, every 30 s) and sends `save.write` | Unchanged on device |
| SDK save client | `packages/sdk/src/saves/client.ts` (`SaveClient`, `PutResult`, `LoadResult`) | `PUT /saves/:gameId/:slot` with `if-match`, `idempotency-key: <deviceId>:<seq>`, retries; 409 keeps a local copy | Its idempotency key shape and keep-both on 409 are exactly what device sync needs |
| SDK outbox | `packages/sdk/src/saves/outbox.ts` (`Outbox`, `OutboxEntry`, `LocalSaveCopy`) | IndexedDB `pending` + `copies` stores | Steam Deck shell can use it as is; Miyoo uses files instead |
| Web host saves | `apps/web/src/features/editor/api.ts` (`putSave`, `getSave`), `apps/web/src/features/editor/hud/saves.ts`, `apps/web/src/routes/game/PlatformHud.tsx` | Host-side save writes and the Saves HUD | Saves HUD gains "Copy from <device>" entries |
| Saves API | `services/api/src/saves/routes.ts`, `store.ts`, `lease.ts`, `status.ts` | Revisioned slots, idempotency via unique `(user, game, slot, device_id, client_seq)`, 409 stale, 423 lease held | Device save import calls `putSaveRevision`; note it asserts a play lease (`assertPlayLease`) |
| Saves tables | `packages/db/src/schema/saves.ts` (`save_slots`, `save_revisions`, `play_leases`) | | Unchanged; one new `save_imports` table for keep-both copies |
| Contracts | `packages/contracts/src/saves.ts` (`SaveSlotSchema`, `SaveRevisionSchema`, `SAVES_ROUTE`, `savesPath`) | Zod schemas + route helpers | Pattern for the new `devices.ts` / `scores.ts` contracts |
| Achievements | `packages/sdk/src/achievements.ts` (`createAchievements`, `AchievementsApi`), `services/api/src/achievements/{routes,store,catalog}.ts`, `packages/db/src/schema/achievements.ts` | `host.events.emit('achievement', …)`; release-scoped catalogs; `source: client/room/admin`; rate limit 30/min | The template for `createScores` and for release-scoped scoreboard definitions |
| Analytics | `packages/sdk/src/analytics.ts`, `services/api/src/analytics/ingest.ts` | Attempt/marker events | `attempt_start/end` durations feed score plausibility |
| Leaderboards / high scores | none (`grep -ri "highscore\|leaderboard"` over `packages services apps/web/src` finds nothing) | | New, built browser-first so it is useful before any handheld ships |
| Auth | `services/api/src/app/principal.ts` (`principalMiddleware`, `requirePrincipal`), `services/api/src/auth/principal.ts` (`sessionResolver`), `services/api/src/app/registry.ts` (`Resolver`, `principalResolvers`) | Bearer/session → `Principal` (`user`, `job`, `service`, `anonymous` in `packages/contracts/src/api.ts`) | Add a `device` principal via a resolver registered in `devices/routes.ts` `setup(deps)` |
| Signed tokens | `services/api/src/app/job-token.ts` (`gmj1.`), `services/api/src/auth/ws-token.ts` (`ogw1.`) | HMAC-SHA256 `prefix.claims.mac` tokens with `timingSafeEqual` | Same style for the export claim token (`ogp1.`) |
| Route mounting | `services/api/src/app/routes-scan.ts` | Every `src/<context>/routes.ts` mounts at its `prefix` | New contexts `devices/` and `scores/` need no wiring |
| Rate limits | `services/api/src/auth/rate-limit.ts` (`createRateLimiter`) | In-memory fixed windows | Pairing and token-poll limits |
| Earlier export plan | `docs/research/2026-12-01-game-export/report.md` §3.2, `draft-tickets.md` E3 | E3 "local-only `SaveClient`", "moving saves between hosted game and export is out of scope for the first slice" | This document is that out-of-scope piece |

## 2. Local file format on the device

### 2.1 Folder layout

Miyoo (Onion and stock both keep user data at the SD root; Onion puts saves under a top-level `Saves/` "which makes
backups easier"): `/mnt/SDCARD/OGM/`. Steam Deck: `$XDG_DATA_HOME/ogm/` (`~/.local/share/ogm/`). Same tree on both,
so one sync library serves both.

```
OGM/
  games/<gameId>/                 export bundle (read-only): game.json, code, assets
  games/<gameId>/game.json        { gameId, releaseId, buildId, exportId, title, saveSchema, scoreboards[] }
  pair.json                       written by the export, deleted after a successful claim (§5)
  data/
    device.json                   { v, deviceId, createdAt, publicKey, runtime, pairedUserId?, pairedName?, apiBase }
    device.key                    32-byte Ed25519 seed, base64; never synced, never in a sync file
    credential.json               { deviceToken } after pairing (bearer for the API)
    seq                           the device's last used sequence number (decimal), see 2.4
    profiles.json                 [{ profileId, name, color, createdAt }]  local players ("Mia", "Dad")
    <gameId>/
      scores.jsonl                append-only score records, one JSON object per line
      saves/<profileId>/<slot>.json      latest save per slot (slot: auto | 1 | 2 | 3)
      saves/<profileId>/<slot>.json.bak  previous good copy
      remote.json                 last server view pulled: save heads, board bests, synced-through seq
  outbox/sync-<deviceId>-<yyyymmdd-hhmm>.ogmsync   written by "Export for OGM" for drag-and-drop (§3.2)
```

`deviceId` is a `StableIdSchema` id (`dev_` + ULID, `packages/contracts/src/design-log.ts`), generated on first boot,
together with the Ed25519 key pair. Generating the key before pairing means records made before pairing are signed
too, and become verifiable the moment pairing binds the public key.

### 2.2 Score record (one line of `scores.jsonl`)

```json
{"v":1,"type":"score","id":"dev_01JF…:1042","device":"dev_01JF…","seq":1042,
 "game":"g_01HZ…","release":"rel_01J…","build":"bld_01J…","profile":"prf_01JF…","player":"Mia",
 "board":"high","value":48200,"run":{"durationMs":312000,"mode":"classic","seed":91233},
 "at":"2026-12-11T14:03:22Z","clock":"untrusted","prev":"Yq3…","sig":"MEUC…"}
```

- `value` is an integer (points, or milliseconds for a time board). Integers keep canonical JSON trivial.
- `board` refers to a scoreboard declared in the game's manifest (§7, Manifest); its `order` (`desc`/`asc`) decides "best".
- `clock` is `trusted` only when the runtime set the time from NTP this boot; otherwise `untrusted`. Ordering never
  depends on `at`.
- `prev` is the base64url SHA-256 of the previous line in this file (empty for the first). Cheap tamper evidence: a
  deleted or reordered line breaks the chain, and the server flags `chain_gap`.
- `sig` is Ed25519 over the RFC 8785 (JCS) canonical JSON of the object without `sig`. With only strings and
  integers, JCS is sorted keys and no whitespace, easy to write in QuickJS.

Every score is a record, not just bests: an append-only log is crash-safe (a torn last line is dropped on read) and
the union merge is trivial. Size is no concern (≈350 bytes a line; 10,000 runs is 3.5 MB).

### 2.3 Save file (`saves/<profileId>/<slot>.json`)

```json
{"v":1,"type":"save","id":"dev_01JF…:1043","device":"dev_01JF…","seq":1043,"game":"g_01HZ…",
 "release":"rel_01J…","build":"bld_01J…","profile":"prf_01JF…","slot":"auto","reason":"pause",
 "baseRevision":7,"saveSchemaVersion":3,"data":{…},"at":"2026-12-11T14:05:00Z","clock":"untrusted","sig":"…"}
```

`baseRevision` is the server `save_revisions.revision` this save descends from (0 if it never came from OGM). It is
what makes the save merge safe (§4.2). Thumbnails are dropped on the Miyoo (no WebP encoder needed; the server
keeps the slot's previous thumbnail).

Writes: write `<slot>.json.tmp`, `fsync`, rename the old file to `.bak`, rename tmp into place, `fsync` the
directory. The SD card is FAT32 (vfat), where rename is not guaranteed atomic, so the reader falls back to `.bak`
when the main file fails to parse or verify. QuickJS has no `fsync` in `std`/`os` (quickjs-ng is adding
`std.writeFile`, an open/write/close shortcut), so the native runtime exposes a small `ogm.fs.writeAtomic(path, bytes)`
binding.

### 2.4 Device sequence and versioning

- `seq` is one counter for the whole device across all games and record types; it only increases. It is persisted
  (write-ahead: bump and fsync `seq` in steps of 16 and hand out numbers from memory, so a crash skips numbers but
  never reuses them). A gap is normal; a **reuse** with different content is a conflict the server flags.
- `v` is the record format version. The server accepts `v` it knows, and stores unknown higher versions raw with
  status `unsupported` (never dropped) so a newer runtime's data survives an older server.
- Game versions: each record names `release` and `build`, exactly as `save_revisions` does today. Save schema
  versions use the existing `saveSchemaVersion` / `migratesFrom` rules (`services/api/src/saves/status.ts`).

### 2.5 The sync file (`.ogmsync`)

One JSON-lines file, so the same parser handles Wi-Fi bodies, dropped files and the API:

```
{"v":1,"type":"header","device":"dev_…","publicKey":"…","runtime":"ogm-miyoo/0.3.0","profiles":[…],"fromSeq":0,"toSeq":1043,"sig":"…"}
{… every score record with seq in range …}
{… the latest save per profile and slot …}
```

It holds no secrets (`device.key` and `credential.json` are never copied in).

## 3. Re-import paths

### 3.1 Comparison

| Path | Needs on device | Needs from user | Capacity | Latency | Trust | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| (a) Wi-Fi sync | Wi-Fi on, paired once | Nothing after pairing | Unlimited, saves included | Seconds after Wi-Fi comes up | Device token + signature | **Default.** "Seamless" when online |
| (b) SD card drag-and-drop | Nothing (menu item "Export for OGM" is optional: the app can read `OGM/data` directly) | Card reader, signed in to OGM in a browser | Unlimited, saves included | Minutes | Signature; account = whoever imports | **Reliable fallback**; also offline pairing |
| (c) QR on screen | A QR renderer (≈ 1-2 KB of C) | A phone signed in to OGM | ~1 KB comfortably (one best, or a batch of up to ~10 scores), no saves | Seconds | Signature + the phone's session | **Delight path** for "show Dad my new record", not for saves |

### 3.2 (a) Wi-Fi sync

- When the runtime sees a network (or at game exit with Wi-Fi on), it posts records with `seq > syncedThrough` in
  batches of 500 to `POST /api/v1/devices/me/sync` (§6.3), then pulls state (`GET /api/v1/devices/me/state`) for the
  games on the card: latest save heads per profile, board bests, newer releases available.
- The server answers with per-record outcomes; the device advances `syncedThrough` to the highest seq for which it
  holds an outcome (accepted, duplicate, flagged or rejected; all are final). Retries are safe because the record id
  is the idempotency key, the same rule `save_revisions_idempotency_unique` already enforces for browser saves.
- "Access games seamlessly": the state response lists games the account has exported to this device and newer
  releases. Downloading new builds belongs to the export research (the bundle format); this API only says "update
  available" and gives the download URL.
- Steam Deck: the shell runs the same sync library on every launch and on `online` events, mirroring
  `SaveClient`'s `onOnline` drain.

### 3.3 (b) SD card into the OGM app

UX (apps/web, a new "Import from a handheld" sheet reachable from the account menu and from a game's page):

1. "Plug the SD card into this computer, then drop the **OGM** folder (or any `.ogmsync` file) here." Accept a
   folder drop (`DataTransferItem.webkitGetAsEntry()` / `<input webkitdirectory>`) so no on-device step is needed;
   the browser reads only `OGM/data/**` and never uploads `device.key` (filtered client-side, and the server rejects
   any body containing a field named like a key).
2. The browser parses and groups locally, then shows a preview before uploading: "Miyoo (Mia, Sam) · 3 games · 41
   scores, 2 new bests · 4 saves (1 conflicts)". Each new best shows player name, game, value.
3. Unknown device: "This device isn't linked to your account yet. Link it?" Yes binds its public key from the header
   to the importing account (trust on first use, by an authenticated user). Offer "Download pair.json" to copy back
   onto the card so the device can also sync over Wi-Fi later (§5.3).
4. Profiles: map each device profile to "me" or keep it as a named player under this account (default).
5. Upload `POST /api/v1/me/device-imports` (§6.4); show the same outcome list the API returns; conflicting saves land
   in the Saves HUD as "Copy from Miyoo".

Idempotent: dropping the same card twice shows "Nothing new". Works with the device completely offline.

### 3.4 (c) QR code

- Device menu "Show my best on a phone": renders a QR of `https://<ogm-host>/s#<payload>`. The fragment never reaches
  server logs; the page posts it with the phone's session.
- Payload (binary, then base64url): `v(1) | deviceId(16, ULID bytes) | gameId(16) | count(1) | count × [seq(4) |
  boardIndex(1) | profileIndex(1) | value(4) | atMinutes(4)] | sig(64)` with one Ed25519 signature over the batch.
  One score is ≈ 113 bytes → ≈ 152 characters, a version 7-8 code at level M; ten scores ≈ 230 bytes. QR byte-mode
  capacity tops out at 2,953 bytes (version 40-L) and 2,331 bytes at M, so saves (tens of KB) are out of scope.
- The phone page shows "Mia scored 48,200 on Rocket Run (Miyoo)" with Claim. The server re-expands the compact form
  into normal records (same `id = device:seq`), so a later Wi-Fi or file import dedupes against it.
- Unpaired device: the score is still claimable, flagged `unsigned_device` (no key bound yet), and the page offers to
  link the device (binds the public key; the device learns of it on its next Wi-Fi sync or file round-trip).
- Screen: 750×560 on the Flip leaves ~8 px modules for a version 8 code; scanning is easy.

## 4. Conflict rules

### 4.1 Scores: grow-only set

- Merge = union by record id (`device:seq`), a G-Set in CRDT terms (Shapiro et al.: "the merger of two G-Sets is
  their union"). Board "best" is a derived max (or min for `asc`), a max-register; it is never stored as the source
  of truth, so no merge can lose a score.
- Server insert: `INSERT … ON CONFLICT(device_id, client_seq) DO NOTHING`. If the conflicting row's content hash
  differs (seq reuse), keep the first, store nothing, report `rejected: seq_reused` and flag the device for review.
- Browser scores use `id = web_<ulid>` from the client (idempotency on retry, like the browser save path's
  `idempotency-key`).
- Deleting a score: owner-only, as a tombstone row (`hidden_at`), never a physical delete, so re-import cannot
  resurrect it.

### 4.2 Saves: descend from a server revision, keep both otherwise

Per-device counters order one device's saves but say nothing across devices, and wall time is untrusted, so plain
last-writer-wins by counter or clock would silently drop progress. Rules, per `(account, game, profile→user, slot)`:

| Server head vs device `baseRevision` | Action |
| --- | --- |
| No slot on server | Create: `putSaveRevision(ifMatch: 0)` |
| `head == baseRevision` | Fast-forward: `putSaveRevision(ifMatch: baseRevision)`, `deviceId`/`clientSeq` from the record (idempotent through the existing unique index) |
| `head > baseRevision` (someone played on the web or another device meanwhile) | Keep both: head untouched; device save stored in `save_imports` and shown as "Copy from Miyoo · Dec 11" in the Saves HUD with "Use this one" (which writes it as a new revision) |
| Same device, several saves for the slot in one batch | Only the highest `seq` is applied (last writer wins **within** a device) |

The device pulls the new head after sync and sets `baseRevision` for its next save. If the server head moved, the
device shows "There's a newer save from OGM: keep yours / use OGM's" (Steam Cloud's model: at launch, when local and
cloud differ, the player picks "Download to this machine" or "Upload to the Steam Cloud"; OGM keeps both instead of
overwriting).

`putSaveRevision` asserts a play lease (`services/api/src/saves/lease.ts`). The import routine acquires the lease for
the device id without `takeover`; if a browser tab holds it, the save goes to `save_imports` (keep both) instead of
interrupting live play.

## 5. Device pairing

### 5.1 Options

| | Claim token in the export bundle | RFC 8628 device authorization grant | TOFU at file import |
| --- | --- | --- | --- |
| Typing on the device | None | None (shows a code + QR) | None |
| Needs network on device | Once, any time before the token expires | Yes, during pairing | No |
| Needs the exporter's involvement | Already signed in when exporting | Someone signed in on a phone/PC approves | Signed in on a PC |
| Risk | Bundle copied to someone else → they claim first; mitigated by single use, short TTL, and never in a public export | Remote phishing of the user code (RFC 8628 §5.4); brute force of short codes (§5.1) | Only binds a key; device has no credential until `pair.json` is copied back |
| Fits | Miyoo personal export (the MVP) | Public/itch exports, Steam Deck, re-pairing, expired tokens | Never-online devices |

### 5.2 Recommendation

Ship **the bundle claim token first, with RFC 8628 as the fallback**, and accept TOFU at file import for devices
that never go online.

- **Claim token.** The export flow (signed-in user) calls `POST /api/v1/devices/pair-tokens`; the response's
  `claimToken` is written to `OGM/pair.json`. Format `ogp1.<b64url claims>.<b64url hmac>` like `gmj1`/`ogw1`,
  claims `{ jti, sub: userId, exportId, exp }`, TTL 30 days, single use (the `jti` row is consumed). On first network
  contact the device posts the token plus its public key to `POST /api/v1/devices/pair/claim` and receives a device
  credential. Public exports (itch.io, "share with a friend") never include `pair.json`.
- **Device code (RFC 8628).** Device posts its public key to the device authorization endpoint, shows `user_code`
  (8 characters from a 20-letter consonant set, shown as `BCDF-GHJK`, as the RFC suggests for input on a phone) and a
  QR of `verification_uri_complete` (`https://<host>/pair?code=BCDFGHJK`), and polls the token endpoint every
  `interval` seconds (default 5), handling `authorization_pending`, `slow_down` (+5 s), `expired_token` and
  `access_denied`. The approval page names the device ("Miyoo Mini Flip · OGM runtime 0.3 · asked 1 minute ago")
  against phishing; the code lives 10 minutes; `/devices/token` and `/devices/approve` are rate limited.
- **Device credential.** An opaque bearer `ogd1.<deviceId>.<32 random bytes b64url>`, stored hashed (SHA-256) in
  `devices.token_hash`; revocable from Settings → Devices. Records are still verified by the Ed25519 public key, so a
  leaked token can submit records only as that device, and revocation stops both.

### 5.3 Pairing over a file round-trip

For a never-online Miyoo: import the card (§3.3), click Link, download `pair.json` (a fresh claim token already
bound to this device's public key), copy it to `OGM/`. On the next Wi-Fi contact the device claims it. Until then,
file import keeps working because the server already knows the device's public key.

## 6. API (services/api)

New contexts, each mounted by `services/api/src/app/routes-scan.ts` with `export const prefix = '/api/v1'`:
`services/api/src/devices/{routes,store,pairing,ingest,verify}.ts` and `services/api/src/scores/{routes,store}.ts`.
Patterns to copy: `playableGame()` and `routeParam()` from `services/api/src/saves/routes.ts` /
`achievements/routes.ts`; `parseBody`/`parseQuery` from `services/api/src/app/validate.ts`; `HttpError` from
`services/api/src/app/errors.ts`; `createRateLimiter` from `services/api/src/auth/rate-limit.ts`; HMAC tokens like
`services/api/src/app/job-token.ts`. Request/response schemas go in a new `packages/contracts/src/devices.ts` and
`packages/contracts/src/scores.ts`, exported from `packages/contracts/src/index.ts`, with `devicesPath()` helpers as
`savesPath()` does.

**Device principal.** Add `| { kind: 'device'; deviceId: string; userId: string }` to `Principal` in
`packages/contracts/src/api.ts`. `devices/routes.ts` exports `setup(deps)` that pushes a resolver onto
`deps.registry.principalResolvers`: a bearer starting `ogd1.` is looked up by hash, revoked or unknown → `null`
(anonymous). Device routes use `requirePrincipal(c, ['device'])`. `principalMiddleware` needs no change except that
agent routes already reject non-`user` kinds.

### 6.1 Pairing

`POST /api/v1/devices/pair-tokens` (user session; owner of the exported games)

```json
// request
{ "exportId": "exp_01J…", "gameIds": ["g_01HZ…"], "ttlDays": 30 }
// 200
{ "claimToken": "ogp1.eyJ….Q2x…", "expiresAt": "2027-01-10T14:00:00Z" }
```

`POST /api/v1/devices/pair/claim` (anonymous; rate limited per IP)

```json
// request
{ "claimToken": "ogp1.…", "deviceId": "dev_01JF…", "publicKey": "b64url-32-bytes",
  "name": "Miyoo Mini Flip", "kind": "miyoo", "runtime": "ogm-miyoo/0.3.0" }
// 200
{ "deviceToken": "ogd1.dev_01JF….k3J…", "userId": "u_…", "displayName": "Kevin", "apiBase": "https://…/api/v1" }
// 409 { "error": "claim_token_used" }   410 { "error": "claim_token_expired" }   422 { "error": "invalid_public_key" }
```

`POST /api/v1/devices/authorize` (anonymous; RFC 8628 §3.1-3.2)

```json
// request
{ "deviceId": "dev_01JF…", "publicKey": "…", "name": "Steam Deck", "kind": "steamdeck", "runtime": "ogm-deck/0.1.0" }
// 200
{ "device_code": "GmRhm…", "user_code": "BCDF-GHJK", "verification_uri": "https://ogm.example/pair",
  "verification_uri_complete": "https://ogm.example/pair?code=BCDFGHJK", "expires_in": 600, "interval": 5 }
```

`POST /api/v1/devices/token` (anonymous; RFC 8628 §3.4-3.5)

```json
// request
{ "grant_type": "urn:ietf:params:oauth:grant-type:device_code", "device_code": "GmRhm…" }
// 400 { "error": "authorization_pending" | "slow_down" | "expired_token" | "access_denied" }
// 200 { "deviceToken": "ogd1.…", "userId": "u_…", "displayName": "Kevin" }
```

`POST /api/v1/devices/approve` (user session; called by the web `/pair` page)

```json
{ "userCode": "BCDFGHJK", "approve": true, "name": "Mia's Miyoo" }
// 200 { "device": { "deviceId": "dev_…", "name": "Mia's Miyoo", "kind": "miyoo" } }   404 { "error": "code_not_found" }
```

`GET /api/v1/me/devices` · `PATCH /api/v1/me/devices/:deviceId` `{ "name": "…" }` · `DELETE
/api/v1/me/devices/:deviceId` (revokes: sets `revoked_at`, clears `token_hash`; records stay).

### 6.2 Scores (browser and shared)

`POST /api/v1/games/:gameId/scores` (user session, `game.play` via `playableGame()`; rate limit 30/min like awards)

```json
// request
{ "id": "web_01JF…", "board": "high", "value": 48200, "releaseId": "rel_…", "buildId": "bld_…",
  "run": { "durationMs": 312000, "mode": "classic" } }
// 200
{ "id": "web_01JF…", "status": "accepted" | "duplicate" | "flagged", "flags": [], "personalBest": true, "rank": 3 }
```

`GET /api/v1/games/:gameId/scores?board=high&scope=mine|account|everyone&limit=20`

```json
{ "board": { "key": "high", "title": "High score", "order": "desc", "unit": "points" },
  "entries": [{ "rank": 1, "player": "Mia", "value": 48200, "at": "…", "source": "device", "deviceName": "Mia's Miyoo" }],
  "mine": { "value": 48200, "rank": 1 } }
```

`scope=everyone` excludes flagged scores; `mine`/`account` include them with `"flagged": true`.
`PATCH /api/v1/games/:gameId/scores/:scoreId` `{ "action": "approve" | "hide" }` (game owner or admin).

### 6.3 Device sync

`POST /api/v1/devices/me/sync` (device principal; body ≤ 2 MB, `application/x-ndjson` or JSON)

```json
// request
{ "header": { "v": 1, "device": "dev_…", "runtime": "ogm-miyoo/0.3.0", "profiles": [{ "profileId": "prf_…", "name": "Mia" }] },
  "records": [ { "v": 1, "type": "score", "id": "dev_…:1042", … }, { "v": 1, "type": "save", "id": "dev_…:1043", … } ] }
// 200
{ "results": [
    { "id": "dev_…:1042", "status": "accepted", "flags": [] },
    { "id": "dev_…:1039", "status": "duplicate" },
    { "id": "dev_…:1040", "status": "flagged", "flags": ["implausible_value"] },
    { "id": "dev_…:1043", "status": "save_conflict", "importId": "imp_…", "headRevision": 9 } ],
  "syncedThrough": 1043 }
```

`GET /api/v1/devices/me/state?games=g_…,g_…`

```json
{ "games": [{ "gameId": "g_…", "latestReleaseId": "rel_…", "updateUrl": null,
    "saves": [{ "profileId": "prf_…", "slotId": "auto", "headRevision": 9, "saveSchemaVersion": 3,
               "payloadGzipB64": "H4sI…" }],
    "bests": [{ "board": "high", "player": "Mia", "value": 48200 }] }],
  "profiles": [{ "profileId": "prf_…", "name": "Mia", "userId": null }] }
```

### 6.4 File import and QR

`POST /api/v1/me/device-imports` (user session; the `.ogmsync` lines as `application/x-ndjson`, ≤ 8 MB). Same
`results` as 6.3, plus `{ "device": { "deviceId": "…", "known": false, "publicKey": "…" } }`.
`POST /api/v1/me/device-imports/link` `{ "deviceId": "…", "publicKey": "…", "name": "…" }` binds a TOFU device and
returns `{ "pairJson": { "claimToken": "ogp1.…", "apiBase": "…" } }` for download.

`POST /api/v1/me/score-claims` (user session) `{ "payload": "<base64url compact QR payload>" }` →
`{ "results": [ … as 6.3 … ], "device": { "known": true, "name": "Mia's Miyoo" } }`.

All three call one function, `ingestDeviceRecords(sqlite, { accountUserId, deviceId, source, records })` in
`services/api/src/devices/ingest.ts`, which verifies, flags, dedupes scores and routes saves through
`putSaveRevision` or `save_imports`, in one SQLite transaction per batch.

## 7. Database (packages/db)

New `packages/db/src/schema/devices.ts` and `packages/db/src/schema/scores.ts`, exported from
`packages/db/src/schema/index.ts`; migration via `pnpm --filter @ogm/db generate --name handheld_sync`
(`packages/db/drizzle.config.ts`). Conventions matched from `saves.ts` / `achievements.ts`: snake_case text ids, ISO
text timestamps, `check()` constraints on enums, `games.id` foreign keys with `onDelete: 'cascade'`, composite
unique indexes for idempotency.

```ts
// devices.ts
devices: id (pk, dev_ ULID), user_id (not null), name, kind enum('miyoo','steamdeck','other'),
  public_key (not null, unique), token_hash (unique, nullable), runtime, paired_via enum('bundle','device_code','file'),
  created_at, last_seen_at, revoked_at
device_profiles: device_id (fk devices cascade), profile_id, name, user_id (nullable: a named player under the device
  owner until mapped to an account), pk(device_id, profile_id)
device_pairings: id (pk), kind enum('bundle','device_code'), user_id (null until approved for device_code),
  secret_hash (claim jti or device_code hash, unique), user_code (unique, nullable), device_id, public_key,
  export_id, expires_at, approved_at, denied_at, consumed_at, last_polled_at
device_sync_batches: id, device_id, account_user_id, source enum('wifi','file','qr'), received_at,
  record_count, accepted, duplicates, flagged, rejected, max_seq   // audit and the owner's "last synced" line

// scores.ts
scoreboard_defs: game_id (fk), release_id, defs_json, registered_at, pk(game_id, release_id)   // like achievement_catalogs
game_scores: id (pk = 'dev_…:seq' | 'web_…'), game_id (fk cascade), board_key, account_user_id (who it counts for),
  profile_id (nullable), player_name, value integer, release_id, build_id, device_id (nullable), client_seq
  (nullable), content_sha256, source enum('web','wifi','file','qr'), signature enum('valid','none','invalid'),
  flags text (JSON array, '' when clean), review enum('auto','approved','hidden'), achieved_at, clock_trusted
  integer, received_at, run_json
  uniqueIndex(device_id, client_seq) where device_id is not null
  index(game_id, board_key, value) ; index(account_user_id, game_id)
save_imports: id (pk imp_…), user_id, game_id (fk), slot_id, device_id, client_seq, base_revision,
  head_revision_at_import, save_schema_version, payload blob (gzip), status enum('pending','applied','dismissed'),
  created_at, resolved_at ; uniqueIndex(device_id, client_seq)
```

### Manifest: scoreboards

Add to the game manifest schema in `packages/contracts/src/game.ts` (beside `saves`, `manualSaveSlots`):
`scoreboards?: { key, title, order: 'desc'|'asc', unit: 'points'|'ms'|'count', max?: number, minRunMs?: number }[]`
(max 8). The release registers them into `scoreboard_defs` as achievements do through
`services/api/src/achievements/catalog.ts`, and the export writes them into `OGM/games/<gameId>/game.json`.

## 8. Anti-tamper for a family app

**Signature.** Ed25519 (RFC 8032): 32-byte public keys, 64-byte signatures, so it fits a QR code, and the server
stores only public keys, so a database leak cannot forge records. On the Miyoo the native runtime links Monocypher (a
single C file with Ed25519) and exposes `ogm.crypto.sign(bytes)`; the private seed never enters JS. The Steam Deck
shell signs in its native side as well. HMAC-SHA256 with a per-device secret (the `gmj1`/`ogw1` style already in
`job-token.ts`) also works and is simpler to verify, but the server would then hold every device's secret and the QR
path gains nothing; keep it as the fallback if Monocypher on the Miyoo toolchain causes trouble.

**Server flags, never silent rejects** (stored on `game_scores.flags`):

| Flag | Rule |
| --- | --- |
| `unsigned_device` | Device public key not bound to an account at ingest (QR or file from a new device) |
| `bad_signature` | Signature does not verify against the bound key (hand-edited file) |
| `implausible_value` | `value > board.max`, or > 10× the account's previous best on the board, or negative |
| `too_fast` | `run.durationMs < board.minRunMs`, or the best rate seen across accounts × 3 |
| `seq_reused` / `chain_gap` | Same seq with different content; `prev` hash mismatch |
| `clock_future` | `clock: trusted` and `at` more than 1 day ahead of server time |
| `burst` | > 120 score records per device per minute of play time |

Flagged scores count for the player's own view ("your best") and are hidden from `scope=everyone` until the game's
owner taps Approve. Nothing is deleted. `bad_signature` also notifies the account owner ("A score from Mia's Miyoo
looked edited").

**What it does not stop, said plainly.** The seed sits in `OGM/data/device.key` on a FAT32 card with no secure
element; anyone holding the card can copy it and sign any score. QuickJS game code and its save JSON can be read and
changed. Signing proves "this came from a device this account paired, and nobody edited the file afterwards without
the key", not "this was earned". Server-side replay of seeded input logs is the only strong defence (the pattern
competitive mobile games use), and it is not worth it for family boards.

**What is enough.** Keys stop casual edits (a child changing `48200` to `999999` in Notepad) and cross-account
spoofing; plausibility bounds catch the rest; owner review handles the leftovers; per-device revocation contains a
leaked key. If OGM later runs public, prize-bearing, cross-family boards, add replay verification for those boards
only.

## 9. SDK change

The seam is the host, not a storage adapter inside the game:

- Games call `HostApi` (`packages/contracts/src/game.ts`); the SDK forwards over the bridge
  (`packages/contracts/src/bridge.ts`, `packages/sdk/src/core/host-api.ts`); the host persists. Saves already work
  this way (`createSaveMachine` → `save.write` → `packages/host/src/frame.ts` `onSaveWrite` → web host `putSave`).
- **Add `host.scores`**, gated by a capability `host.scores` (games check `host.capabilities.has('host.scores')`, as
  with `host.runOptions`):

```ts
// packages/contracts/src/game.ts, in HostApi
scores?: {
  submit(board: string, value: number, run?: { durationMs?: number; mode?: string; seed?: number }): void;
  best(board: string, scope?: 'mine' | 'device' | 'account'): Promise<{ value: number; player: string } | null>;
  top(board: string, limit?: number): Promise<{ player: string; value: number }[]>;
};
```

- SDK: new `packages/sdk/src/scores.ts` with `createScores(host, build)` mirroring `createAchievements` in
  `packages/sdk/src/achievements.ts` (validates integer ≥ 0, known board; non-published builds show the `(test)` toast
  and store nothing). Bridge: add `score.submit` (game → host) and `score.query` / `score.result` (request/response)
  envelopes in `packages/contracts/src/bridge.ts`. Do not overload `host.events.emit` (its `kind` union
  `'achievement' | 'analytics' | 'checkpoint'` is fire-and-forget, and `best()` needs an answer).
- **Hosts implement it:**
  - Web (`apps/web/src/features/editor/frame.ts`, a new `apps/web/src/features/editor/hud/scores.ts` beside
    `achievements.ts`): `POST /games/:gameId/scores` with a client `web_<ulid>` id, durable through an outbox store
    (add a `scores` object store to `Outbox` in `packages/sdk/src/saves/outbox.ts`, version 2 upgrade) so offline
    browser scores also sync on `online`.
  - Steam Deck shell: the export's offline host (E1 in `docs/research/2026-12-01-game-export/draft-tickets.md`)
    implements `host.scores` and saves through the shared device-sync library writing the §2 files.
  - Miyoo native runtime: implements the same bridge messages in its host layer and appends to `scores.jsonl`.
- **Shared device-sync library**: a new `packages/device-sync` in plain TypeScript with no DOM: record types and Zod
  schemas from `@ogm/contracts`, JCS canonicalisation, JSONL reader (drops a torn last line), merge and cursor logic,
  `.ogmsync` writer, QR compact encoder. It takes injected `fs`, `http` and `sign` functions, so it compiles for
  QuickJS (native bindings) and runs in the Deck shell and in apps/web (file import preview uses the same parser).
- `SaveClient` itself does not need a file mode: on the device the host never calls the cloud directly; the
  device-sync library does. E3's "local-only `SaveClient`" remains for the HTML export.

## 10. Recommended tickets

| # | Goal | Files | Acceptance |
| --- | --- | --- | --- |
| H1 | Contracts for device records, scoreboards, devices API | `packages/contracts/src/devices.ts`, `scores.ts` (new), `game.ts` (manifest `scoreboards`, `HostApi.scores`), `bridge.ts` (`score.*`), `api.ts` (`device` principal), `index.ts` | Schemas round-trip fixtures in `fixtures/`; a v2 record parses as `unsupported`, not an error; contract tests pass |
| H2 | DB tables | `packages/db/src/schema/devices.ts`, `scores.ts` (new), `schema/index.ts`, generated migration | `pnpm --filter @ogm/db test` (drizzle-kit check) passes; unique `(device_id, client_seq)` enforced in a test |
| H3 | Browser high scores end to end | `packages/sdk/src/scores.ts` (new), `packages/sdk/src/index.ts`, `services/api/src/scores/{routes,store}.ts` (new), `apps/web/src/features/editor/hud/scores.ts`, `frame.ts`, `outbox.ts` (scores store) | A fixture game submits, reloads, `best()` returns it; retry with the same id → `duplicate`; offline submit syncs on `online`; draft builds store nothing |
| H4 | Device pairing (bundle claim + RFC 8628) | `services/api/src/devices/{routes,pairing,store}.ts` (new), resolver in `setup()`, `apps/web` `/pair` route and Settings → Devices | Claim token single use (second claim 409), expired 410; device code flow returns `authorization_pending` then token after approve; `slow_down` when polled faster than `interval`; revoked token → 401 |
| H5 | Ingest: verify, flag, merge | `services/api/src/devices/{ingest,verify}.ts`, `scores/store.ts`, `saves/store.ts` (call only) | Table-driven tests for every flag in §8; same batch twice → all `duplicate`; save with `baseRevision == head` fast-forwards, `< head` → `save_conflict` row in `save_imports`; lease held by a tab → conflict, not 423 |
| H6 | Wi-Fi sync endpoints | `services/api/src/devices/routes.ts` (`/devices/me/sync`, `/devices/me/state`) | A simulated device syncs 1,500 records in 3 batches, `syncedThrough` correct after a mid-batch disconnect; state returns heads and bests |
| H7 | `packages/device-sync` library | new package; tests in vitest | Writes §2 layout to a temp dir; torn last line dropped; JCS output matches RFC 8785 vectors for strings/ints; builds an ES2020 bundle with no DOM globals (runs under `qjs` in CI if available) |
| H8 | SD card import UX | `apps/web` import sheet, `POST /me/device-imports`, `/me/device-imports/link` | Dropping a fixture `OGM/` folder previews counts, never uploads `device.key` (test inspects the request), links an unknown device, second drop says "Nothing new"; conflict appears in the Saves HUD |
| H9 | QR score claim | `packages/device-sync` encoder, `apps/web` `/s` route, `POST /me/score-claims` | A generated QR for one score decodes on a phone page, claims once, later file import of the same seq → `duplicate` |
| H10 | Saves HUD "Copy from device" | `apps/web/src/features/editor/hud/saves.ts`, `PlatformHud.tsx`, `GET/POST /games/:gameId/saves/imports` | Pending import listed with device name and date; "Use this one" writes a new revision; "Dismiss" keeps the row as `dismissed` |
| H11 | Export writes `pair.json` and `game.json` | export pipeline (E4 in the 2026-12-01 draft tickets, owner TBD by the handheld export plan) | Personal export contains a valid claim token; public export contains none (test) |
| H12 | Owner review of flagged scores | `apps/web` game page, `PATCH /games/:gameId/scores/:id` | Flagged score hidden from `everyone`, visible to the player; Approve shows it; `bad_signature` sends the owner a notice |

Order: H1 → H2 → (H3, H4, H7 in parallel) → H5 → (H6, H8, H9, H10) → H11, H12. H3 ships value on the web before any
handheld exists.

## 11. Open questions for Kevin

1. Do kids on a shared Miyoo need their own OGM accounts, or are named device profiles under the parent enough?
   (Recommendation: profiles; map to an account only if that child has one.)
2. Who approves flagged scores: the game's owner (creator) or the device's owner (parent)? (Recommendation: the
   game's owner for shared boards; the device owner always sees their own.)
3. Should a personal export include the claim token by default, with a "sharing this file? make a public export"
   warning? (Recommendation: yes.)

## Sources

Fetching pages directly was blocked in this session (rfc-editor.org, datatracker.ietf.org, partner.steamgames.com,
help.steampowered.com and sdk.play.date did not resolve), so the facts below come from search-result extracts of
these pages. RFC 8628 field names, the `slow_down` +5 s rule and the 5 s default interval are from memory of the RFC
and should be checked against §3.2/§3.5 before H4 is built.

| Topic | Source | Used for |
| --- | --- | --- |
| Device authorization grant | [RFC 8628 (RFC Editor)](https://www.rfc-editor.org/rfc/rfc8628.txt), [IETF datatracker](https://datatracker.ietf.org/doc/rfc8628) | Pairing without a keyboard, `verification_uri_complete` QR, polling errors |
| Ed25519 sizes | [RFC 8032](https://datatracker.ietf.org/doc/html/rfc8032), [Go crypto/ed25519](https://pkg.go.dev/crypto/ed25519@go1.27.3) | 32-byte keys, 64-byte signatures, seed vs expanded key |
| CRDTs | [Shapiro et al., CRDTs overview (2018)](https://www.lip6.fr/Marc.Shapiro/papers/CRDTs-Springer2018-authorversion.pdf), [Shapiro slides 2011 (merge = max)](https://pages.lip6.fr/Marc.Shapiro/slides/CRDTs%20Google%20Zurich-2011-09.pdf), [Wikipedia: CRDT](https://en.wikipedia.com/wiki/Conflict-free_replicated_data_type) | G-Set union for scores, max register for bests, why LWW loses data |
| Steam Cloud conflicts | [Steam Support: Cloud conflict](https://help.steampowered.com/faqs/view/68D2-35AB-09A9-7678), [Elden Ring community thread on the dialog](https://steamcommunity.com/app/1245620/discussions/0/3183486955459079928/), [Steamworks Cloud docs](https://partner.steamgames.com/documentation/cloud) | Conflict shown at launch; "Download to this machine" vs "Upload to the Steam Cloud" |
| Steam Deck offline | [GamingOnLinux: Valve improves Deck offline mode](https://www.gamingonlinux.com/2022/08/valve-improves-steam-deck-offline-mode/page=1/), [Steam Deck forum thread](https://steamcommunity.com/app/1675200/discussions/1/3416557114743699786) | Offline/online transitions are a known source of sync failures: sync on every launch and `online` |
| PICO-8 cartdata | [PICO-8 API docs: cart data](https://pico-8-docs.netlify.app/cheatsheet/cart-data), [cartdata race condition (itch.io)](https://itch.io/t/3629828/cartdata-race-condition) | Prior art: 64 numbers keyed by a cart id string; shared ids share storage; races when two carts write: our per-game folder and atomic writes avoid both |
| Playdate scoreboards | [Playdate forum: addScore needs boardID](https://devforum.play.date/t/scoreboard-api-playdate-scoreboards-addscore-requires-boardid-not-boardname/16179), [pdScoreboards local fallback](https://devforum.play.date/t/playdate-scoreboards-helper-script/11797), [playdate-nim scoreboards](https://samdze.github.io/playdate-nim/scoreboards.html), [Playdate SDK docs](https://sdk.play.date/3.1.1/) | Prior art: board-id keyed `addScore(boardID, value, cb)`, `getPersonalBest`; developers built a local fallback when the service is unreachable, which is the shape `host.scores` takes |
| RetroAchievements | [libretro docs: RetroAchievements](https://docs.libretro.com/guides/retroachievements), [RetroPie forum on softcore/hardcore copies](https://retropie.org.uk/forum/post/33538) | Hardcore disables savestates/cheats and keeps separate hardcore/softcore unlocks: the model for keeping flagged scores apart instead of deleting them. No official source found on queued offline hardcore unlocks |
| Score tampering | [Unity Cloud Code: cheat prevention](https://docs.unity.com/cloud-code/cheat-prevention), [dev.to: server-authoritative score validation](https://dev.to/gowtham_r_2002/dont-trust-the-score-building-server-authoritative-validation-for-a-prize-based-mobile-game-246i), [Google Play Games leaderboards](https://developer.android.com/games/pgs/leaderboards?hl=en) | Range checks per level, replay as the only strong defence, client checks are reversible |
| QR capacity | [Thonky: QR character capacities](https://www.thonky.com/qr-code-tutorial/character-capacities), [php-qrcode terminology](https://php-qrcode.readthedocs.io/en/main/Appendix/Terminology.html) | 2,953 bytes at 40-L, 2,331 at 40-M; EC levels |
| Miyoo SD layout | [Onion features: saves in /Saves](https://onionui.github.io/docs/features), [Onion 4.1 FAQ](https://onionui.github.io/docs/4.1/faq), [Onion fresh install](https://onionui.github.io/docs/installation/fresh) | Top-level user-data folder convention; stock SD cards are slow and unreliable (another reason for `.bak`) |
| Atomic writes | [quickjs-ng PR 932 (`std.writeFile`)](https://github.com/quickjs-ng/quickjs/pull/932), [npm write-file-atomic](https://redirect.github.com/npm/write-file-atomic) | QuickJS write idiom; temp + fsync + rename + dir fsync |
| Earlier OGM export research | `docs/research/2026-12-01-game-export/report.md`, `draft-tickets.md` | Miyoo hardware, E1 offline host, E3 local saves |
