# Device sync

Use `@gm/device-sync/device` in the handheld Player. It includes the signed device store, pairing and sync, and the portable filesystem interfaces. The full `@gm/device-sync` entry adds browser-safe parsing of `.ogmsync` files and dropped `OGM/data` trees using the shared record schemas.

`@gm/device-sync/node` exports `nodePlatform(root)` for tools and tests. On the device, provide its `ogm.fs` functions, secure random bytes, and the runtime clock status through `DevicePlatform`. Reuse one `DeviceStore` per device process so the sequence reservation has one writer.

`DeviceStore.open(platform)` initializes the local identity, profile and sequence. Scores append to a per-game signed log. Saves use signed slot files and can recover the previous authenticated copy. The local board combines each profile's best score with the last remote snapshot.

Use `store.remoteSaveHead(gameId, profileId, slot)` for the base revision of the next local save. It returns the latest server revision in the local snapshot, or zero when there is no known head for that slot.

`writeOgmsync(store, { fromSeq })` emits the public header and the signed records after that sequence. `parseOgmsync(text)` preserves the versions it recognizes, newer records, and invalid lines for review. `readDataTree(files)` accepts paths and text or text-reading callbacks. It reads public metadata, score logs, and save slots from the selected tree.

`syncOnce({ store, http, apiBase, deviceToken })` uploads batches of up to 500 records and 2 MiB. It saves acknowledged progress in `data/remote.json` and refreshes remote state in groups of up to 64 games.

Use `claimPairing(platform, http)` to exchange `pair.json` and recover interrupted pairing. The local `data/credential.json` can carry a digest of the consumed claim for cleanup. The helper returns the shared `PairClaimResponse` shape to its caller.

Use `scoreClaimQr(appOrigin, score)` from `@gm/device-sync/qr` to draw a signed local score as a QR. Render the returned dark modules on a light background with an integer scale and a four-module margin. The phone opens the configured app's `/s` route and claims the original record using the paired account. A score that exceeds the QR limit can still sync over Wi-Fi or from its `.ogmsync` file.

Use `@gm/device-sync/save-qr` to encode the existing signed record from `store.readSave`. If `encodeSaveQrEnvelope` returns null, offer SD or Wi-Fi export. The QR envelope caps the complete canonical record at 65,536 inflated bytes and the versioned compressed envelope at 2,292 bytes. Try `encodeSaveQrStatic` with the configured save-claim URL prefix ending in `#`. If the link exceeds the 213-byte V10-M budget, use `encodeSaveQrFrames` for up to twelve V10-M frames. Draw `renderSaveQr` modules with the same margin and scaling as score QR.

On the receiving side, `@gm/device-sync/save-qr-decode` reads the envelope or URL and assembles numbered frames with one `SaveQrCollector` per scan session. The collector returns the record once and closes on a conflicting transfer. The caller must verify the record against the paired device's public key before importing it. QR preserves the device, sequence, signature and canonical record digest used by SD and Wi-Fi.

Run `pnpm --filter @gm/device-sync test` for the package suite and the QuickJS run. The runtime check also builds the browser entry and enforces the minified device bundle limit of 80,000 bytes.
