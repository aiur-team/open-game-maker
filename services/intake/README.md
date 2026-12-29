# `@ogm/intake`

This no-port service consumes open Drive queue entries one at a time. It blocks drops that failed integrity checks, deduplicates by drop id and sorted MD5 set, and runs `gm packs import` under `nice -n 10`. It auto-confirms Kenney CC0 only when the normalized `License.txt` has the exact SHA-256 stored in the licence table; keyword matches and every other unknown licence remain quarantined for a named-human confirmation.

The Drive `Maps` folder has its own polling loop so long local-model batches do not delay pack imports. It verifies the newest cumulative manifest and the checksums of its downloads, including files referenced in older revisions. Map exports (VTT, image-variation zips, loose images and animations) are read in place; only facts, previews, records and tags are written to the private inspiration collection. It runs `scripts/py/maps/vtt_intake.py` with the audio worker's Python environment and the host's `heavy-run.sh` scheduler. Qwen is the local primary tagger and CLIP is the labelled fallback. No cloud inference is used. Tiles, scene art and other archives outside the map-export naming convention remain in quarantine and are listed with their place in `places.json`.

Tagged looks and previews are reused for unchanged images. If Qwen cannot finish a look, the valid and fallback cards are indexed and the revision remains pending for a retry. A completed revision has a `maps-tagged.json` receipt next to its manifest. Older covered revisions also get receipts, and existing `intake.json` history is preserved. The map collection stays `awaiting-license` with local-only vision rights until a human confirms the source licence.

The systemd unit is owned by OGM-002. Its entrypoint is:

```sh
node services/intake/dist/main.js
```

Configure the unit with `OGM_ASSETS_ROOT` (the `assets-local` library) and `OGM_STATE_DIR` (normally `~/.local/state/ogm`). It polls every 30 seconds, backs off for five minutes after an import error, and writes `OGM_STATE_DIR/intake/status.json` and `OGM_STATE_DIR/intake/maps-status.json` with counts and the last 50 completed jobs for the respective polling loops. It emits newline-delimited `intake.*` events to stdout for the journal and binds no socket.

The service never reads Drive credentials and never moves or deletes Drive or quarantine files.
