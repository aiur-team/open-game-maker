# Player-owned game data foundations

Some engines need files supplied by the player. The owned-data APIs provide a device-local store, compatibility
checks, and a read-only Emscripten mount helper. They do not import or publish an engine or its original files. There
is not yet a player-facing import or deletion screen, an authorized external-game adapter, or a private data channel;
these APIs are not a complete playable feature.

A game's optional `ownedData` manifest declaration describes a pack ID, title, supported input kinds, required marker
paths, optional SHA-256 edition markers, and an intended mount. It contains metadata, not file bytes. The declaration
is **not an access grant**: games control their own manifests. A future host must approve the exact game, build and pack
before any file is handed over. Do not authorize preview code, an arbitrary matching manifest, or another game on the
same origin. Use the runtime `ownedDataSchema` as well as the emitted JSON Schema: normalized-name uniqueness, edition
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
checks required marker paths and, when declared, identifies an edition by hashing bounded marker files. This is a
compatibility check, not proof of ownership. ZIP extraction and a file-picker UI are not implemented. No original game
bytes are included in fixtures, source, builds or server requests by these APIs.

In an Emscripten worker with WORKERFS linked and exported, an adapter can import `mountOwnedData` from
`@gm/sdk/owned-data` with the explicit WORKERFS backend and Blob files. Before mounting the pack, configure all
filesystem mounts and create the save roots and the mount's parent directory. The helper resolves symlinks, rejects
overlap and persistent `syncfs` ancestors, and creates a new mountpoint. Do not later add a persistent ancestor.
It returns an unmount function. WORKERFS is read-only, but an adapter must audit other persistence mechanisms and
independently restrict its save exports to known save paths and exclude the data mount from saves, rooms, logs, reports,
captures and builds. Code allowed to read a pack can still copy or transmit it, so only a reviewed and authorized
engine/build can be trusted with it. A read-only mount alone does not enforce that policy.

**Do not send files to a game frame with the existing bridge.** Opaque sandboxed frames cannot prove their document's
identity to that bridge: the same window reference can point to a replacement document after a navigation or redirect.
Published `/g/` frames also share one origin. Before this feature can be enabled, a future integration needs a
host-verified binding between the connected document and the approved build, plus tests for navigation and redirects.
It also needs a player-facing import/delete flow, a compatible adapter, and a save/export audit. These items remain on
#1389. The browser/WASM runtime foundation in #1385 does not establish that document binding.

The store and mount helper do not establish licence rights, verify purchases, enable cross-device copies, or resolve the
separate DevilutionX commercial-use restriction.
