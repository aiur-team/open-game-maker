# Player-owned game data

In **Settings → Devices → Game files**, a signed-in player can prepare their own RollerCoaster Tycoon 2 data by
choosing a ZIP or installation folder. The picker checks for `Data/g1.dat` and accepts a single enclosing folder. ZIP
files must be unencrypted, in one volume, and use stored or deflate entries. Files are streamed into local storage and checked
against the ZIP checksum. Imports allow up to 10,000 files, 4 GiB per file, and 8 GiB in total.

The player can remove a pack from **Game files** or choose **Delete files and sign out** from Account. An imported
pack is available only on that device and browser profile. OpenRCT2 playback still needs a reviewed adapter and build;
the [experimental worker proof](shim-openrct2.md) is not yet approved for play.

A game's optional `ownedData` manifest declaration describes a pack ID, title, supported input kinds, required marker
paths, optional SHA-256 edition markers, and an intended mount. It contains metadata, not file bytes. The declaration
is descriptive. The app approves the exact game, build, pack, and adapter digest independently of the manifest. Use the
runtime `ownedDataSchema` as well as the emitted JSON Schema. Normalized-name uniqueness, edition
ID uniqueness, conflicting marker paths, and relationships between markers and edition hashes require cross-field
validation. The ready handshake ignores an unrecognized owned-data declaration instead of blocking an existing game.

The web app's `createOwnedDataStore` stores files under the app origin, keyed by the signed-in account and pack. It
requires OPFS and Web Locks, checks the account and session throughout asynchronous operations, and uses local records
for the player's own-copy statement, edition, file sizes, import time and storage-persistence result. List and delete
operations are scoped to the current account. A failed replacement before commit retains the previous pack; if a
session change races the atomic commit, the store attempts to restore the previous record. A storage failure during
commit or restoration can leave the outcome uncertain; recheck the pack after signing in. Old committed revisions are
retained until deletion so that files already handed to a running game remain readable. This uses extra device
storage. Incomplete staged revisions are reclaimed on a later store access when the current record is intact.
The list identifies damaged metadata or missing files by pack ID without hiding other packs, so a damaged pack can be
deleted before a fresh import.
Persistence is best-effort and browser eviction requires a fresh import. The account separation is enforced by
app code, not a cryptographic boundary against another script or a person with access to the same browser profile.

`validateOwnedData` checks selected files and folders before storage, strips one selected top-level folder when needed,
checks required marker paths and, when declared, identifies an edition by hashing bounded marker files. It checks
compatibility. The own-copy statement records the player's confirmation. Fixtures use synthetic bytes, and import never
uploads the files.

## Delivering files to a reviewed game

The host's `OwnedDataFrameLaunch` option requires the exact approved game and archived build, the chosen pack, the
adapter's SHA-256 integrity value, and an in-memory browser session check. In published play mode the host can use a
private `/d/` grant or the authenticated asset transport. Scenario parameters, replay, snapshots, rooms, and host audio
mirroring are unavailable in this frame. The legacy route creates an opaque `srcdoc` document containing only the
integrity-pinned classic script `ogm-owned-data-adapter.js`. The authenticated route also creates an app-authored opaque
document: its binding proof and per-document challenge never go to the games host. The document fetches only that script
through its authenticated asset channel and checks the exact bytes before running it. It does not read the game's HTML.
The script calls `receiveOwnedData` synchronously to open a dedicated port using the challenge. The host rechecks the
session before delivering Blob files over that port. A replacement document cannot inherit the port. The ordinary JSON
bridge carries no pack data.

Authenticated private frames currently reject threaded WASM builds until the bootstrap supports cross-origin isolation.

Pass the returned `hostOrigin` to SDK boot and use `assetBase` for approved build files. When `assetPort` is present,
install the authenticated transport using `installOwnedDataAssets` from `@gm/host/owned-data-assets`. The adapter must
verify the integrity of any executable dependencies it loads, including worker and WASM bytes. Reject redirects for
those loads. Dynamic scripts loaded from the authenticated build require an integrity value; the adapter is responsible
for verifying any script or worker blob bytes it creates. Workers must use blobs instead of a build URL. Verify the
adapter digest against the exact bytes delivered by the selected asset transport. Before
enabling a build, audit its network, worker, boot, and save paths. Test on the deployed app and game origins with a
synthetic pack, including a changed script digest, navigation, and a change of account during the read. A CSP inherited
from the app must allow the trusted inline bootstrap and approved adapter.

In an Emscripten worker with WORKERFS linked and exported, an adapter can import `mountOwnedData` from
`@gm/sdk/owned-data` with the explicit WORKERFS backend and Blob files. Before mounting the pack, configure all
filesystem mounts and create the save roots and the mount's parent directory. The helper resolves symlinks, rejects
overlap and persistent `syncfs` ancestors, and creates a new mountpoint. Do not later add a persistent ancestor.
It returns an unmount function. Call `assertOwnedDataSaveIsolation` immediately before export to check that the data
mount remains read-only and disjoint from the declared save roots. Use the canonical mount path in both calls. This
allows the guard to reject any later alias. Export only specific native save files and reject symlinks at each save
path component. Code that can read the files can copy them, so audit the entire approved build.
Keep the original data out of saves, rooms, logs, reports, captures, and builds.
[Emscripten filesystem reference](https://emscripten.org/docs/api_reference/Filesystem-API.html).

OpenRCT2 requires files from the player's own copy. DevilutionX is outside the catalog under its current engine license.
[OpenRCT2 data requirements](https://docs.openrct2.io/en/latest/installing/getting-rct2.html),
[DevilutionX license](https://github.com/diasurgical/DevilutionX/blob/master/LICENSE.md).
