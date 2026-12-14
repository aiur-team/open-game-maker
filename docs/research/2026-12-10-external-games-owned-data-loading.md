# External games IMP-12: loading a player's own game data privately (#1389)

Research, 2026-12-10. OGM core main at `0a9146128`. Docs only: no code, fork, shim, manifest field, catalog entry or
ticket comes from this page.

**Status.** External-game work is still research-only (Kevin, 2026-11-26: "save the rest in tickets though, just park
them"). #1389 stays `agent:parked`; Kevin listed it as P4 research on 2026-12-10. A like on OpenRCT2 or DevilutionX is
not approval to import either game.

**What this page answers.** Some liked open engines only run with the original commercial game's files: OpenRCT2 needs
RollerCoaster Tycoon 2 (or RCT Classic), DevilutionX needs Diablo's MPQ archives. How could a player who owns the game
give OGM those files so that they stay **private to that player**: never committed, never hosted, never in a public
build, save, artifact, report or another account? What do the licences and terms constrain, and which storage and
isolation options fit OGM's frames?

**What it does not cover.**

- How to play each game unchanged, where to buy it, reviews: #1376 (PR #2413,
  `docs/research/2026-12-10-external-games-play-originals.md`).
- Lifecycle, pause, input, audio, threads and the Emscripten helper: #1377 (PR #2414,
  `docs/research/2026-12-10-external-games-integration-families.md`), sections 3.7, 5.1, 5.2 and 5.5. This page cites
  them and does not repeat them.
- Cross-origin isolation (#1385), async/multi-file saves (#1386), network exceptions (#1391).
- Legal advice. This page records what the licences and project docs say. Whether OGM may offer a given engine is
  Kevin's call, with counsel if the product is commercial.
- Any way to obtain game data without owning it. Nothing here describes, links or tests one.

**Method.** Read OGM at the pinned commit (frame sandbox, CSP, bridge caps, SDK asset cache, player access). Shallow
clones of the upstream web loaders, the OpenRCT2 docs and MDN's and Emscripten's docs at the commits in
[Sources](#sources). Nothing was built or run, and no game data was used. Labels: **fact** (read in code or docs at a
pinned commit), **proposed** (a recommendation, not decided), **open** (Kevin or a build test decides), **pending
evidence** (needs a measurement).

## Outcome

If #1389 is ever unparked and built, a signed-in player opening a data-backed game (for example OpenRCT2) sees one host
screen: "this game needs your own copy". They pick the files from their device. The host checks them, keeps them in
storage on that device under their account, and hands them to the game frame at each start. The files never travel to
an OGM server, another account, a room peer, a save, a bug report or a build. The player can see what is stored and
delete it. Their saves stay separate and exportable without the data.

## 1. Answer in one screen

1. **Both upstream web builds already work the private way: client-side only.** OpenRCT2's web loader asks for a zip
   holding `Data/ch.dat`, unpacks it into an IndexedDB-backed folder `/RCT` and starts the engine
   (`emscripten/static/index.js` 112–146). DevilutionX's web page has a file manager that writes the player's `.mpq`
   files into its IndexedDB-backed save folder (`Packaging/emscripten/file-manager.js` 58–116). Neither uploads the
   files anywhere. **Fact.**
2. **That pattern cannot be copied into OGM's frame as is.** Players play from sandboxed `/d/` frames with an opaque
   origin (`docs/player-access.md`: grants are on by default and "the app uses session-bound `/d/` URLs"), and frames
   without `allow-same-origin` cannot use IndexedDB or the origin private file system (#1377 §5.1). Published `/g/`
   frames share **one origin for every game**, so a frame-local store would let any other game on that origin read the
   files (`packages/host/src/frame.ts` 119–122). **Fact.**
3. **Recommended shape: a host-owned, device-only data store in the app origin.** Proposed:
   - The **app** (not the game) owns an import screen, keeps the files in its own origin private file system (OPFS),
     keyed by user id and data-pack id, and asks for persistent storage.
   - At game start the host hands the bytes to the frame on a **separate MessagePort as transferred `ArrayBuffer`s or
     `Blob`s**, not on the JSON bridge, which caps a message at 262,144 bytes (`BRIDGE_MAX_BYTES`).
   - The engine helper mounts them read-only (Emscripten MEMFS, or WORKERFS in a worker) at the path the engine
     expects. The data path is never part of a save snapshot.
4. **No server copy in the first version.** Server-side "private locker" storage would make OGM a host of copyrighted
   files, even if only one account can read them. It adds liability, breach impact and storage cost for a P4 feature.
   Cross-device convenience is the only gain; re-importing on a new device is the accepted cost. **Proposed**; Kevin
   can reopen it (open question 2).
5. **Licences split the two engines.** OpenRCT2 is GPL-3.0 (file headers), so OGM may build and serve the engine; the
   RCT2 files stay proprietary and come from the player. DevilutionX is under the **Sustainable Use License**, which
   allows use "only for your own internal business purposes or for non-commercial or personal use" and distribution
   "only if you do so free of charge for non-commercial purposes" (`LICENSE.md`). The data loader does not change that:
   DevilutionX in a commercial or paid OGM is blocked by the engine licence, whatever the data path. **Fact** (licence
   text); the product decision is **open**.
6. **OGM cannot verify ownership.** A file on disk is not proof of purchase. Upstream projects rely on the player's own
   statement ("You'll need to have a copy of RCT2 or RCTC", OpenRCT2 docs; "You'll need access to the data from the
   original game", DevilutionX README). OGM's role is the same: never supply, host or share the data, and let the player
   bring their own. **Proposed.**

## 2. What each engine needs (facts)

| Engine      | Data the player supplies                                                                                                                                                                                                                                                    | How the upstream web build takes it                                                                                                                                                                                                                                                                                       | Points that matter for OGM                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OpenRCT2    | "the object files (containing graphics, sounds and models) from the original RollerCoaster Tycoon 2 or RCT Classic" (`installing/getting-rct2.rst`). RCT1 data is optional: "recommended, but not required" (same page).                                                       | `<input type=file>` takes one zip; accepted if it holds `Data/ch.dat` or `RCT/Data/ch.dat`; extracted with JSZip into IDBFS at `/RCT`; engine started with `--user-data-path=/persistent/` (`index.js` 112–146). Engine assets (`assets.zip`) are separate and versioned by `GetVersion` (`index.js` 149–190).              | Data (`/RCT`), user data and saves (`/persistent`) and engine assets (`/OpenRCT2`) are already **separate mounts**, which maps cleanly onto "data read-only, saves separate". The loader also fetches `api.github.com` for a changelog (`index.js` 100–106), which OGM's CSP refuses (`connect-src 'self' blob: data:`); a shim drops it. Threads and `blob:` scripts are #1377 §3.7. |
| DevilutionX | `DIABDAT.MPQ`; for Hellfire also `hellfire.mpq`, `hfmonk.mpq`, `hfmusic.mpq`, `hfvoice.mpq` (`README.md` 27–32). A shareware `spawn.mpq` can replace `DIABDAT.MPQ` for the shareware part (README 27).                                                                       | `emscripten_pre.js` fetches `spawn.mpq` from the server folder if present (60–95). The file manager accepts `.mpq` files by drag-drop or picker and writes them to `/libsdl/diasurgical/devilution/`, the **same IDBFS mount that holds saves and settings** (`file-manager.js` 82–107, `emscripten_pre.js` 41–42). | Data and saves share one folder upstream, so a shim must mount the data separately and keep it out of the save snapshot (the snapshot is an allow-list of save paths, #1377 §5.1). OGM must not ship `spawn.mpq` from its server: this pass did not establish its redistribution terms, so the "serve it if present" branch is removed (proposed). Engine licence: row 5 of section 1. |

## 3. Licence and terms constraints

| Item                           | What it says                                                                                                                                                                                                       | Consequence for OGM                                                                                                                                                                                                                                         | Label        |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| OpenRCT2 engine                | GPL-3.0 ("OpenRCT2 is licensed under the GNU General Public License version 3", source headers).                                                                                                                  | OGM may build, patch and serve the engine; the shim and patches it serves with it fall under GPL obligations (offer source).                                                                                                                                 | Fact         |
| DevilutionX engine             | Sustainable Use License 1.0: personal, non-commercial or internal-business use; distribution only free of charge and non-commercial; keep notices; modified copies carry a prominent notice (`LICENSE.md`).        | Fine for a free, personal OGM instance. Blocks DevilutionX in any paid or commercial OGM catalog. Notices must travel with the served build.                                                                                                                  | Fact / open  |
| RCT2 and Diablo data           | Proprietary game content; both projects tell players to supply their own copy (OpenRCT2 docs; DevilutionX README).                                                                                                 | OGM never commits, bundles, hosts, caches on a server, mirrors or shares it. This also covers the shim repo, the blob store, `assets-local/`, CI fixtures, test captures and review media.                                                                   | Fact         |
| Shareware `spawn.mpq`          | Named as an alternative in the DevilutionX README.                                                                                                                                                                 | Not served by OGM. A player could pick it like any other file; it is treated the same as owned data (device-only).                                                                                                                                           | Proposed     |
| Store EULAs (GOG, Steam)       | Not read in this pass.                                                                                                                                                                                              | Whether a store licence allows use with a third-party engine in a browser is the player's licence question, not something OGM can check. Read before unparking.                                                                                              | Open         |
| Ownership                      | No technical proof is possible from the files alone.                                                                                                                                                                | The import screen states that the player must use their own copy (product wording: open question 4). OGM does not try to "verify" purchases or read store accounts.                                                                                         | Proposed     |
| Screenshots of play            | Gameplay frames show the proprietary art.                                                                                                                                                                           | Bug-report captures (`packages/contracts/src/reports.ts`, up to 3 captures) and any review media of a data-backed game are uploaded to OGM. Default: no automatic capture for these games; a player-sent report says so first (open question 5).            | Proposed     |

## 4. Where the data can live: options

OGM constraints that decide this (all **fact**):

- Player frames are `/d/` with an opaque origin (`frame.ts` 119–122; `services/games-host/src/server.ts` 153–162), so
  IndexedDB, Cache API and OPFS are not usable inside them.
- Published `/g/` frames get `allow-same-origin`, but every game shares the games-host origin, and "quotas and eviction
  criteria … apply to an entire origin" (MDN, Storage quotas). A store there is readable by every other game.
- The bridge is JSON strings capped at 262,144 bytes (`packages/contracts/src/bridge.ts` 24,
  `packages/iframe-bridge/src/port.ts` 59, 143). Data packs are far larger (size per pack: pending evidence).
- The SDK already keeps an asset cache with IndexedDB and the Cache API where the frame has storage
  (`packages/sdk/src/assets/cache.ts`); it is a shared build cache, not a private per-user store.

| Option                                                                | Private to the player?                                                                                                     | Works in `/d/` frames? | iPhone                                                                                                    | Verdict                                                                                                                             |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| A. Frame-local store (upstream pattern: IDBFS in the game)            | No on `/g/` (shared origin); impossible on `/d/`.                                                                           | No                     | —                                                                                                         | Rejected.                                                                                                                           |
| B. App-origin OPFS, keyed by user and pack, handed over by transfer   | Yes, per device and per account. OPFS is "private to the origin of the page and not visible to the user" (MDN, OPFS).      | Yes (transfer works into opaque frames) | Pending evidence: OPFS on a real iPhone; eviction rules below.                                                                  | **Recommended** for the first version.                                                                                              |
| C. Separate "data vault" origin in a hidden frame                      | Yes, and isolated from app scripts too.                                                                                     | Yes                    | Third-party storage partitioning applies (not verified in this pass); more moving parts.                                     | Later, only if app-origin scripts are judged too broad a trust boundary.                                                            |
| D. Server-side private locker (encrypted, per account)                | Private by access control, but OGM then **hosts** the files.                                                                | Yes                    | Works on any device.                                                                                      | Not in the first version (section 1, item 4). Open question 2.                                                                      |
| E. Pick the files every session, keep nothing                          | Yes; nothing stored.                                                                                                        | Yes                    | Works, but large picks on a phone every time.                                                             | The fallback when storage is refused or evicted, and a "do not remember" choice on the import screen.                              |
| F. Keep a File System Access directory handle (`showDirectoryPicker`) | Yes; files stay where the player keeps them.                                                                                | Picker needs the app page (needs user activation, MDN). | Marked experimental, with a compat table (MDN); not a phone path.                                         | Optional desktop enhancement later, never the only path.                                                                            |

Storage durability (MDN, Storage quotas, **fact**): data is "best-effort" by default and can be evicted under storage
pressure unless `navigator.storage.persist()` is granted. Safari "proactively evicts data when cross-site tracking
prevention is turned on. If an origin has no user interaction … in the last seven days of browser use, its data created
from script will be deleted." So the host must expect the data to vanish and ask again (option E), never fail silently.

## 5. Proposed design (if unparked)

All **proposed**; nothing here is decided or filed.

### 5.1 Manifest declaration

A data-backed game declares what it needs; the host owns everything else. Sketch:

```ts
// manifest.ownedData (proposed, not in packages/contracts)
{
  id: 'rct2',                       // stable pack id, also the storage key
  title: 'RollerCoaster Tycoon 2',  // shown on the import screen
  accepts: ['zip', 'folder', 'files'],
  detect: [{ path: 'Data/ch.dat' }],      // marker files that must exist
  editions: [{ id: 'rct2', sha256: { 'Data/ch.dat': '<hash>' } }], // optional, hashes only
  mount: '/RCT',                    // where the helper mounts it, read-only
}
```

The shim repository ships **only** marker paths and hashes, never bytes. Hashes let the host name the edition (RCT2 vs
RCT Classic, Diablo vs Hellfire vs shareware) and refuse a wrong pick early. Whether to ship hashes at all is open
question 3; marker paths alone are enough for a first version.

### 5.2 Import flow (host screen, app origin)

1. The game requests `ownedData`; the host checks the store for `(userId, packId)`. Found → step 6.
2. The host shows its import screen: what is needed (from `title`), a picker (file, zip or folder), the own-copy
   statement (open question 4), and "remember on this device" (on by default).
3. The host validates in the app: marker files present, optional edition hash, size sane. Nothing is sent to a server.
4. The host writes the files to OPFS under `ogm-owned-data/<userId>/<packId>/` with a small local record: pack id,
   edition, file list, sizes, hashes, import time. This is the provenance record IMP-12 asks for; it stays on the device.
5. The host calls `navigator.storage.persist()` once, after the import (a user action), and records the answer.
6. At start, the host opens a dedicated MessagePort to the frame and **transfers** each file as an `ArrayBuffer` (or
   posts a `Blob` for WORKERFS). The engine helper mounts it read-only at `mount` before `main()`.
7. A settings entry lists stored packs per account with size, edition and a delete control. Sign-out of a shared device
   offers to delete that account's packs. Deleting removes the OPFS folder and the record.

### 5.3 Isolation rules

- **Account.** The key includes the user id, so a second OGM account on the same browser sees nothing. (Same browser
  profile means the same OPFS, so this is access control in host code, not a browser boundary. Delete-on-sign-out
  covers shared devices.)
- **Game.** Only a game whose manifest names the pack id receives it. A game cannot list or request other packs.
- **Saves.** The mount path is excluded from every save snapshot and from the file-bundle format (#1377 §5.5: "never
  includes game data archives"). Saves stay exportable on their own, as IMP-12 requires.
- **Rooms.** Data never crosses a room. Each player brings their own copy; a lockstep room compares edition ids and
  refuses a mismatch instead of sending files.
- **Reports, telemetry, captures.** No data bytes, file names or hashes go into telemetry. Captures follow section 3,
  last row.
- **Repos and CI.** No data, extracted sprites or captures of the game in `games/`, `assets-local/`, the blob store,
  test fixtures or PR media. Tests use a synthetic pack with the same marker paths and invented bytes.

### 5.4 Memory and size

Transferring moves the buffer without copying (MDN, Transferable objects), but MEMFS still holds the whole pack in the
WASM heap. Emscripten's WORKERFS "provides read-only access to `File` and `Blob` objects inside a worker without copying
the entire data into memory and can potentially be used for huge files" (Emscripten `Filesystem-API.rst`), but it only
runs in a worker. For a large Diablo archive on an iPhone this decides whether the game fits in memory at all. **Pending
evidence:** pack sizes and peak memory on a real iPhone with each mount.

## 6. Interfaces

- Consumes: frame and port setup (`packages/host/src/frame.ts`, `packages/iframe-bridge`), save snapshot rules
  (#1386, #1377 §5.5), the Emscripten family helper (#1377 §6, #1385).
- Provides (proposed): `manifest.ownedData`; a host data port (`ownedData.request` → transferred files); an
  app-origin store module; a settings list of stored packs. All would live in `packages/contracts`, `packages/host` and
  `apps/web`, never in a game repo.

## 7. Implementation units (only if Kevin unparks #1389)

Not filed. Order matters: 1 and 2 need no game data at all.

1. Contract: `ownedData` schema and the data-port messages in `packages/contracts`; done when a schema test accepts the
   sketch above and rejects bytes inside a manifest.
2. App store: OPFS module keyed by user and pack, with persist, list and delete; done when unit tests pass against a
   synthetic pack and a second account cannot read the first's pack.
3. Host handoff: dedicated port, transfer, read-only mount in the Emscripten helper; done when a fixture engine reads a
   synthetic marker file through the mount in a `/d/` frame.
4. Import screen and settings list in `apps/web`, in the existing glass system; done at 390x844 and 844x390 with the
   synthetic pack.
5. Per-game shim config for OpenRCT2 (marker `Data/ch.dat`, mount `/RCT`, drop the changelog fetch). DevilutionX only
   after Kevin's licence decision.

## 8. Test scenarios

| Scenario                         | Input                                                    | Expected                                                                                       |
| -------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Wrong files                      | A zip without the marker file                            | Import refused with the expected marker named; nothing stored                                  |
| First import                     | Synthetic pack with the marker                           | Stored under `(user, pack)`; game starts; no network request carries the bytes                 |
| Second account, same browser     | Account B opens the same game                            | Import screen shown; A's pack not offered                                                      |
| Other game asks for the pack     | Manifest without `ownedData: rct2`                       | Request refused                                                                                |
| Save and export                  | Save after play, export it                               | Save contains only save paths; no file under the data mount                                    |
| Evicted storage                  | Delete the OPFS folder between sessions                  | Import screen again, with "your copy is no longer on this device"; no crash                    |
| Delete                           | Delete from settings                                     | Folder and record gone; next start asks again                                                  |
| Network audit                    | Full import and play with the request log on              | No request body or URL from the import contains pack bytes, names or hashes                    |

## 9. Risks

| Risk                                                                                              | Early signal                                                | Fallback                                                                    |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------- |
| A shim or helper leaks data into a save, report or log                                            | Network audit test; save-size jump after a data mount        | Allow-list save paths; refuse saves over a size budget for data-backed games |
| iPhone memory cannot hold a whole pack in the WASM heap                                           | Section 5.4 measurement                                      | WORKERFS in a worker build; else desktop-only for that game                 |
| Safari evicts the pack after 7 days without use                                                   | Players report repeated imports                              | Option E with a clear message; option F on desktop                          |
| A future paid OGM ships DevilutionX                                                               | Licence check at catalog time                                | Keep DevilutionX out of any paid catalog (section 3)                         |
| Someone commits extracted art or captures to a game repo                                          | Review; a CI check for marker filenames (proposed)           | Remove and rewrite history before merge                                     |

## 10. Open questions

| Question                                                                                                  | Recommended default                                                       | What changes if answered differently                                                             |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 1. Kevin: is OGM (or any instance offering these games) meant to be free and non-commercial?              | Assume it may become commercial; keep DevilutionX research-only           | If it stays free and personal, DevilutionX becomes possible under its licence                     |
| 2. Kevin: should a player's data follow them to another device (server locker)?                          | No; device-only, re-import on each device                                 | A server locker needs legal review, encryption, deletion guarantees and storage budget            |
| 3. Engineering (record, do not ask): ship edition hashes in the public shim?                              | Marker paths only in v1; add hashes when an edition mismatch bites         | Hashes give better errors but are one more thing to maintain per edition                          |
| 4. Kevin: exact wording of the own-copy statement on the import screen                                    | One short line plus the pack title, no checkbox                           | A checkbox or longer terms text adds friction but a clearer record                               |
| 5. Kevin: may players send bug reports with screenshots from these games?                                 | Yes, but the report screen says the image shows the original game's art   | If no, reports from data-backed games carry text and logs only                                   |
| 6. Engineering: store EULAs (GOG, Steam) for RCT2 and Diablo                                             | Read them before unparking; record what they say about third-party engines | A clause against third-party engines would move the game to "play the original only" (#1376)     |

## 11. Ticket map

| Ticket | Finding that informs it                                                                          |
| ------ | ------------------------------------------------------------------------------------------------ |
| #1377  | §3.7 engine facts reused; this page adds the data path, not a new family                         |
| #1380  | Section 5.1 storage redirect must exclude the data mount                                          |
| #1385  | OpenRCT2 still needs isolation or a single-thread build before any data loader matters           |
| #1386  | Save snapshots and the file-bundle format must never include the data mount                       |
| #1389  | This page                                                                                         |
| #1391  | Rooms never transfer data; peers compare edition ids                                              |

## Sources

OGM (core main `0a9146128`):

- `docs/player-access.md`: grants on by default, players use `/d/` URLs
- `packages/host/src/frame.ts` 119–122: frame `sandbox` with and without `allow-same-origin`
- `services/games-host/src/server.ts` 153–162: CSP sandbox on `/p/`, `/d/`, `/l/`
- `packages/contracts/src/game-headers.ts`: CSP (`connect-src 'self' blob: data:`)
- `packages/contracts/src/bridge.ts` 24 and `packages/iframe-bridge/src/port.ts` 59, 143: `BRIDGE_MAX_BYTES`
- `packages/contracts/src/reports.ts`: report captures
- `packages/sdk/src/assets/cache.ts`: in-frame asset cache
- `docs/research/saves-and-snapshots-1454.md`
- `research` branch: `docs/research/2026-11-26-armor-voice-external-games/context-dump.md`, appendix section 9
  (IMP-12: "User-local asset import, version detection, isolation, cache deletion and license provenance"; "RCT2/other
  lawful owner data never enters public shim/artifact/source or another account; save files remain separately
  exportable") and the OpenRCT2 and DevilutionX profiles
- Open PRs #2413 (#1376) and #2414 (#1377), read on 2026-12-10

Upstream (public; shallow clones read on 2026-12-10):

| Project      | Files read                                                                                                                                                        | Commit                                     |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| OpenRCT2     | [OpenRCT2/OpenRCT2](https://github.com/OpenRCT2/OpenRCT2) `emscripten/static/index.js`                                                                             | `7b4c5109286229b9b08b2a63f07909e38489d259` |
| OpenRCT2 docs| [OpenRCT2/docs](https://github.com/OpenRCT2/docs) `installing/getting-rct2.rst`                                                                                   | `7b4283a04974bd74e795584f83ca91b23da0e7e7` |
| DevilutionX  | [diasurgical/DevilutionX](https://github.com/diasurgical/DevilutionX) `LICENSE.md`, `README.md`, `Packaging/emscripten/*`, `CMake/platforms/emscripten.cmake`       | `e33eee28d016bb5c6c352a0551f886569c956bbb` |
| MDN          | [mdn/content](https://github.com/mdn/content): Origin private file system; Storage quotas and eviction criteria; `showDirectoryPicker`; Transferable objects; `<iframe>` | `9c00b49f98ccf4672e5678a7d86dd78c41283fbc` |
| Emscripten   | [emscripten-core/emscripten](https://github.com/emscripten-core/emscripten) `site/source/docs/api_reference/Filesystem-API.rst` (WORKERFS)                          | `d300541dadcbb9787dfa66bbfeee154f08c5f014` |

Not reachable from this session: docs.openrct2.io and developer.mozilla.org (read from their source repos instead);
GOG and Steam EULAs (open question 6).
