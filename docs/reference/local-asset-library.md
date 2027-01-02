# Local asset library (`assets-local/`)

Purchased and downloaded asset packs live in `assets-local/` at the repo root. Git ignores the folder, because some packs are personal licenses and none of the raw files may be committed. `gm packs import` writes this layout, and the originals here are the off-Railway backup that B11 asks for.

Signed-in clients can browse `GET /api/catalog/assets`, filter with `q`, `kind`, `pack`, `style`, `type`, `license`,
`use`, and `aiGenerated`, and follow `nextCursor` with the `cursor` parameter. Repeat `kind`, `pack`, `style` or `type`
to match any of the values; `style=none` selects assets with no style family, and `type` is the card's narrower type
(`character`, `prop`, `building`; `ui` or `loop` for sounds). Facet counts cover every match of the query. Results default to the `in-game` use; pass `use=all`
to include reference-only material. `GET /api/catalog/assets/<encoded-id>` and `GET /api/catalog/packs/<id>` return
details, while `GET /api/catalog/packs` lists packs and their counts. Media URLs in an asset response require a signed-in
session; audio and model sources support byte ranges. The catalogue reads the local index and pack metadata, and does not
copy their files.
For glTF models with separate buffers or textures, `sourceResources` maps the card's declared relative resource names
to authenticated media URLs. Only in-game assets expose these resources.
Rig identifiers and canonical clip roles, when present in a card, let clients select compatible animation previews.
An editor can link to the catalogue with `?rig=<encoded-asset-id>` to offer that in-game model as an animation preview rig.
Selecting an asset opens its catalogue preview. Available animation, model, audio, map and sprite players use the
card's media and playback metadata; assets without suitable media show their available image or an unavailable message.
Search results can include collection cards, marked `cardType: "collection"`, with their covered kinds in `kinds` and
`kind: null` when none are classified;
facet counts count individual assets. Font cards use `kind=font` and include their measured font metadata and effective rights.
Use the returned `nextCursor` as an opaque value for the next page of the same search. A cursor from another search, or
one issued before the catalogue was rebuilt, returns `409` with `restart: true`: fetch the first page again.

Taxonomy tree nodes can include `thumbnail: { url, url2x }` for 256 px and 512 px cover images. A node keeps its cover when the game scope or filters change. The authenticated media route rechecks the depicted catalogue assets and their current rights.

In a game's editor, open Assets and select Asset scope to set which artists, styles, packs and sub-packs the game draws from.
Choose Artists, Styles, or Packs. Artist and style cards show artwork from their own packs when available. Activate a card
to cycle through clear, included, and excluded. The Save asset scope check stores the current draft.

## Layout

```
assets-local/
  catalog.json                         # generated: one entry per pack (scripts/assets/build_catalog.py)
  packs/<pack-id>/
    pack.json                          # manifest (below)
    icon.png                           # vendor preview, when there is one
    <version>/
      originals/                       # untouched download (zip / unitypackage), for re-import
      extracted/                       # unpacked content; vendor wrapper folders stripped
    thumbnails/                        # drawn previews: <key>.png for a card, file-<hash>.png for a file without one
  bundles/<bundle-id>/
    bundle.json                        # which packs came out of this bundle
    <version>/originals/               # the bundle archive, stored once
    <version>/extracted/               # bundle-level leftovers (readme, vendor index, goodies)
  tools/<tool-id>/<version>/           # vendor apps, e.g. the Kenney launcher AppImage
  inspiration/<id>/<version>/          # reference-only collections (no in-game rights), same shape as packs/
  previews/<hh>/<hash>-<kind>.<ext>   # card previews (thumb, sheet, waveform PNG, 2 s clip OGG) of shareable assets
  private/
    previews/<hh>/...                  # previews of private vendors' assets (never served publicly)
    catalogue-thumbnails/taxonomy-v1/ # content-addressed taxonomy card WebP images and their manifest
    hash-manifests/<name>.txt          # "sha256  bytes  path" of every file of a collection, carded or not
    blocklist/redistribution-none.txt  # gm packs blocklist: the commit check's hash feed (OGM_BLOCKLIST_FILE)
  derived/<pack-id>/                   # variants made from a pack's files; inherit its rights
  derived/kaykit/lineups/              # set-wide thumbnail lineups per category, paginated (preprocess_kaykit.py)
  audio-styles/<style>-<mood>.mp3      # 60 s style montages the Sound step plays (style_montages.py), host-local
  index/cards.index.json               # gm's card index (gm packs index rebuilds it; a stale one is refreshed per changed pack)
  index/cards.ids.sqlite               # card lookups, editor set/pack slices, offsets and per-pack stamps
  index/current -> sets/<id>           # the live set: the two files above and catalog-search.sqlite are links through it
  index/maps.index.json                # gm maps index: rights-gated map and tileset metadata
  index/catalog-search.sqlite          # gm assets search / gm work search snapshot (gm packs index; a stale one answers with a warning while one background rebuild refreshes it)
  inbox/                               # Drive watch-folder intake (scripts/drive-sync/)
    queue.jsonl                        # one line per downloaded drop, appended by the listener
    quarantine/<time>-<slug>-<id8>/
      manifest.json                    # Drive ids, MD5s, kinds, license files, archive checks, strict default rights
      files/...                        # downloaded files, read-only, never unpacked or run here
      intake.json                      # service result; confirmation updates awaiting-license to imported
```

`gm assets use`, `gm assets register` and `gm assets search` trust the index while no card is added, removed or
renamed and no collection card changes; they also check the files behind each card they return. A card edited in
place can therefore be missed by a search that would newly match it until `gm packs index` runs, or until any command
that reads the whole index finds the edit and refreshes that pack.

The API reads complete SQLite publications from `cards.ids.sqlite` and `catalog-search.sqlite`.
`cards.index.json` and these two files change together: a build writes all three to a new folder in `index/sets/`, then
replaces the one link `index/current`. A build that stops before that leaves the last complete set live. A command that
finds the card index stale answers from memory and starts a background build of a whole set. `gm publish --check` writes
no index at all. A copy of `index/` must keep its relative links.
Browsing can use the preceding publication while a writer prepares a replacement. Thumbnail grants
require a sidecar for the current card JSON. Slot locks also verify the selected source cards against
the publication. Run the updated `gm packs index` once when upgrading from older SQLite formats,
before starting the API. Include `--import-previews` if the library serves imported thumbnail blobs. The host's
`ogm-index-freshness rebuild` also updates both publications and preserves unchanged preview hashes.
The ID sidecar stores card payloads alongside the existing offsets and preprojects placeable pieces
for editor browsing by style set or pack. Allow disk space for the previous database and its replacement
during the rebuild. The host rebuild gives the card index process a 4096 MiB Node old-space budget.
`ogm-index-freshness cards` only reads the cards and names each one that the rebuild would refuse. An update runs it before
its build, with the new version's code.

- **Pack ids** are `<vendor>-<name>` in kebab case, e.g. `synty-polygon-viking-realm` or `kenney-racing-kit`. Kenney's `Archive` and `Early access` copies add `-archive` and `-early-access` suffixes, because their names clash with current packs.
- **Versions** come from the vendor: the archive name for Synty (`v3`, `1.0.4`), and the pack's `License.txt` for Kenney (`2.0`), falling back to the bundle version. A new version goes in a new folder next to the old one, and `current` in `pack.json` moves to it.
- **Packs from a bundle** keep no originals of their own. `pack.json` points at the bundle and the path inside it.

## Map-inspiration index

On the asset host, run `gm maps import <layout.json>` for each reviewed graph before rebuilding the index. Use the
[C3 map layout schema](../../packages/contracts/schemas/map-layout-spec.schema.json), with `extraction.status` set to
`extracted` and `source` set to the exact card ID and source hash used at extraction. The command fills in room
areas, size classes and `tags.computed`. Before import, verify and record the extraction's polygon validity, room
overlap, connection placement, graph connectivity, and image grid alignment for gridded maps. Keep candidate JSON,
source maps and imported graphs private. Leave uncertain extractions as image references for review.

Keep each source card version tied to its original image hash. If the image changes, create or update its versioned
source card through intake before extracting from the new bytes. Retagging preserves intake-owned source metadata.

`gm maps index` writes `index/maps.index.json`: one row per inspiration map and one per tileset. A map row carries its C3 §12 layout joined from a validated layout spec, plus the card's own `map.layout` block. Vision-authorized map rows also include the title, collection, source and thumbnail paths and source hash. A tileset row carries its set, biome, drawn features and grid.

Drive Maps images are indexed per variation, including gridded and gridless versions. A local Qwen3-VL-2B pass tags each distinct look once, validates every field, retries incomplete or repeated answers, and records why any field is empty. CLIP is an explicitly labelled fallback when Qwen cannot complete a look. The checkpoint retains the exact source and preview hashes, model, tags and retry evidence for resuming the run. Search terms include the measured and judged map features, descriptions and look tags.

Rows are gated on rights at build time: a map needs `vision-input` or `derive-layout`, and a tileset needs `in-game`. Joining or retrieving a graph still requires `derive-layout`. A map without a graph shows `-` for unknown counts. Specs whose `tags.computed` disagree with their graph are reported and left out.

The file is derived data: delete it and `gm maps index` rebuilds it from the cards. `gm packs index` refreshes it too. **Rights are checked when the index is built**, so re-run one of those commands after confirming a licence or changing a card's rights; until then the old rows stay served.

After agent-side selection, `gm maps info <map-card-id> --json` reads the chosen map's validated abstract graph. It
returns no source file or preview path; rendering comes from the game's chosen visual set, not the inspiration source.

## Hash blocklist and preview blobs

Run `gm assets inventory` in the game on the host and commit the resulting `assets.inventory.json`. Its checksum makes
changes visible, and builds without a library use the committed inventory to check vendored files and source rights.
The inventory covers only the packs of the game's own assets and their sources: their folders in `packs/`, `sets/`,
`inspiration/` and `derived/`, their cards, and the manifests those cards name. Other packs, and folders all packs share
such as `previews/`, are not in it, so adding or changing an unrelated pack never makes it stale. When the library is
available, checks compare the inventory against those packs; a mismatch, or a pack in the lock that the inventory does
not cover, requires a refreshed, committed inventory. The full-library check stays on the host: with a library, vendored
files are also compared with every pack, bundle, variant and preview in it. The commit service reads the library through
`OGM_ASSETS_ROOT` in `ogm-commit.env`. The catalogue must list the game's packs, with complete extractions and
manifests. Missing, incomplete, or mismatched evidence causes a refusal. The inventory has the 25 MiB limit of any other
file in a game repository, about 600,000 file hashes.

`gm packs blocklist` hashes every file of each collection whose resolved `redistribution` is `none`: `packs/<id>/<version>/{originals,extracted}` and `packs/<id>/thumbnails/` (or all of `inspiration/<id>/`), every preview its cards reference, `derived/<id>/`, and the lines of its `collection_info.hash_manifest` (re-prefixed `manifest/<id>/`). It writes one sorted `sha256  bytes  path` line per file to `$OGM_BLOCKLIST_FILE`, else `private/blocklist/redistribution-none.txt`, with paths relative to `assets-local/`. The commit service refuses any file whose sha256 is listed. Re-runs only hash files whose size or mtime changed (`private/blocklist/cache.json`); `--no-cache` rehashes everything. Rights come from a fresh read of the cards, and an unreadable collection card makes the command exit 1.

Every resized catalogue tile carries an embedded private-preview marker, including tiles from free assets: the same preview bytes can be shared by cards with different rights. The commit service rejects unchanged marked files, including small or renamed files, in its diff and release checks. Free assets remain available through the normal vendoring path. This is an accidental-copy safeguard, not access control: re-encoding can remove metadata, and a PR check runs after a push to a public branch. Keep paid previews out of public repositories. Deploy the marker-aware commit service before the API; the API checks its authenticated loopback capability before serving a marked tile and falls back to the original authorized preview if the check fails. If rolling the commit service back to a version without marker support, stop publication and public-repository pushes until a marker-aware guard is restored.

`gm packs index --import-previews` copies `previews/`, `private/previews/` and `private/hash-manifests/` into the blob store at `$OGM_BLOB_ROOT` (content-addressed, idempotent) and records `previews.blob` and `visibility` (`private` for `private/` keys) on the index entries. A public collection's own preview outside those folders (usually `packs/<id>/icon.png`) is copied too, so the New Game tiles can show it; private and paid collections' are not. Card files and originals are never written or moved.

Existing packs can be inspected for discovery metadata with `python3 -I scripts/assets/backfill_pack_discovery.py --root assets-local --all`. Add `--apply` on the host to write collection cards and recover Unity scenes and prefabs into new `discovery-sources/` directories; originals and existing extracted files are not changed. An existing extracted Unity source is reused only when its GUID and content match. Recovered sources use a deterministic path and content check, allowing a retry after source publication even if a package has no sidecar. Use `--only <pack-id>` for one pack. The command refuses unconfirmed collections and refuses to overwrite an existing recovery directory when additional sources remain to be recovered. For tier-2 packs it fills pack metadata but leaves scene recovery for per-file rights review. An apply exits nonzero when it reports missing classifications, scene previews, or archives it cannot scan; it does not guess a style or camera when the evidence is missing. Supply `--classifications <json>` to provide reviewed values as an object keyed by pack id, with `style_family` and/or a `cameras` array. Use `--metadata-only` to apply classifications later without recovering the sources again. It never generates scene previews. Rebuild the card index with `gm packs index` after applying changes.

`gm packs index --families` recomputes every style family's coverage from the rebuilt card index and rewrites `packages/asset-cards/data/style-families.json`. Creation choices require environment and props and, except for the approved Realistic 3D family, characters. If required coverage is missing, the command exits 1 and leaves the family file unchanged. Realistic 3D currently has no character packs.

In New Game, open **Look → Pixel art → Drawn** to preview Pixel Frog’s Tiny Swords Free Pack, Enemy Pack, and Warfare together. Use a private repository for games made with Drawn. The library stores the set record and baked preview under `sets/drawn/`. The `sets/pixelfrog-tiny-swords` directory link preserves the set ID used by existing selections and lets the signed-in showcase route find the media.

New Game Look offers Isometric, Pixel art, Chunky low poly, Detailed low poly, Stylized 3D, Realistic 3D, Flat cartoon and Sketch. It offers sets by default. Mark a set with `creation_choice: false` to keep it in Adjust only. When every set in a family is marked this way, as in Flat cartoon and Sketch, Look offers the whole family. Adjust also offers packs outside a set. The curated registry assigns every pack to at most one look without changing its source files. The `photoreal` ID remains for Realistic 3D and existing `simple-low-poly` selections remain readable.

## `pack.json`

```json
{
  "id": "synty-polygon-shopping-plaza-map",
  "vendor": "synty",
  "title": "POLYGON - Shopping Plaza Map",
  "category": null,
  "license": "synty-personal",
  "license_source": "Synty personal-use licence",
  "attribution": "none required",
  "source": { "label": "Synty Studios", "url": "https://example.com/vendor-pack" },
  "requires": ["synty-polygon-shops"],
  "current": "v2",
  "versions": {
    "v2": {
      "format": "source-zip",
      "originals": ["POLYGON_Shopping_Plaza_Map_SourceFiles_v2.zip", "Read_Me_Shopping_Plaza_Map.txt"],
      "extracted_files": 464,
      "file_types": { "fbx": 416, "png": 43, "tga": 3, "txt": 2 },
      "added": "2026-10-25"
    }
  }
}
```

- `license` is an SPDX id (`CC0-1.0`) or a vendor class (`synty-personal`: personal purchase under the Synty EULA, never committed or redistributed). `license_source` says where the license came from when the pack has no license file.
- `attribution` is the exact credit line, or the literal `none required`. `source` names the vendor or drop and may
  include its public source URL. These four fields are copied into every game lock entry; paid pack bytes and download
  locations are never exposed.
- `format` is one of:
  - `source-zip`: the vendor's engine-neutral FBX/PNG download;
  - `unitypackage`: unpacked without Unity, with Unity `.meta` files dropped and `.prefab`/`.mat` kept as references;
  - `bundle`: the pack came out of a bundle (`bundle`, `bundle_path`).
- `requires` lists packs this one needs, e.g. a map pack that reuses another pack's models.

## Which download to take

| Vendor format                                      | Take it?                                                                          |
| -------------------------------------------------- | --------------------------------------------------------------------------------- |
| Synty **SourceFiles** / **Source_Sprites**         | Yes, first choice. Plain FBX/OBJ/PNG.                                             |
| Synty **Unity** `.unitypackage`                    | Only when there is no SourceFiles option. It is a tar.gz with raw FBX/PNG inside. |
| Synty **Unreal** zip, Sidekick Character Tool (UE) | No. Only `.uasset` files, which need the Unreal Editor (B12).                     |
| Kenney All-in-1                                    | Yes. CC0; each pack already ships GLB/OBJ/FBX/PNG/OGG.                            |

## 3D packs

A 3D pack is carded by `preprocess_3d.py`, which is vendor-agnostic: Kenney, KayKit, Quaternius and the
Synty POLYGON packs all go through it. Synty (`synty-personal`) and any other paid pack stay private —
the pipeline writes only to the local library, never to a published preview, and no file leaves the host.

```
assets-local/packs/<pack-id>/
  <version>/extracted/            # vendor source tree; hashed, never edited in place
  <version>/extracted/glb/<key>.glb   # written by the Blender conversion step
  cards/<key>.card.json           # measured card, one per canonical model
  thumbnails/<key>.png            # renderer output
  lineup.png / lineup.html        # pack lineup
```

- The **canonical file** for a model is its glTF when the pack ships one, else its GLB, else the GLB the
  conversion writes under `extracted/glb/`. Every other format stays attached to the card as a companion.
- **Conversion** runs headless Blender per source and embeds materials, textures and animations in the
  GLB. Source units vary by vendor, so `--scale` is explicit; the QA report flags a pack whose models
  disagree with their neighbours so a wrong scale is visible rather than silent.
- Cards carry numbers, not prose: triangles, bounds, footprint in cells, material slots, rig id and
  clips. `oversized-for-mobile` marks a model over the mobile triangle budget. Device-tier _files_ are
  not made here — `gm build assets` (OGM-063) produces them from the polycount the card records.
- Output is deterministic apart from `provenance.*.at`; re-running with unchanged sources rewrites no
  card. Locked human fields (`provenance` entries with `"locked": true`) survive a re-run.
- On a shared library, pass `--skip-rebuild` when carding packs in batches. After the last batch, rebuild the
  catalog and card index on the asset host.
- A skeleton-only export with measured clips produces an animation card with its target rig ID.
- SIDEKICK Goblin Fighters has modular FBX parts with configurable palettes. `sidekick_preview_jobs.py` maps the
  vendor's character recipes to local colour maps, and the `thumb_px` mode of
  `skills/gm-sprite-forge/scripts/pixel_preview_rig.py` frames each part individually in its rest pose.
  Render one direction with the managed image Python environment and one Blender process on the heavy-work gate.
  After inspecting the finished PNGs in `thumbnails/`, use `sidekick_preview_cards.py --pack <pack-dir> --out <stage>`
  to stage source cards and sibling image thumbnails with their existing catalogue IDs. Publish the staged thumbnails
  first and move the complete staged card directory into the pack before the host rebuilds the catalogue and index.
- For a single pack, append `--pack <pack-id>` to
  `node services/api/dist/catalog/warm-thumbnails.js <assets-root>` and
  `node services/api/dist/catalog/preview-coverage-report.js <assets-root>`. The commands read current pack cards
  and source files. The scoped warmer skips the library-wide cache inventory.

## Scripts (`scripts/assets/`)

- `audit_license_metadata.py`: lists every installed pack whose `pack.json` lacks licence, licence source, explicit
  attribution, or source metadata. Run `python3 scripts/assets/audit_license_metadata.py assets-local` after imports.
- `import_synty.py`: moves the listed Synty downloads from `~/Downloads` into `packs/`, then unpacks and writes `pack.json`. Add new rows to `PACKS` for new downloads. Packs already extracted are skipped.
- `import_kenney_bundle.py`: splits the Kenney All-in-1 zip into one pack per folder, reads each `License.txt`, and installs the launcher under `tools/`. Some archive packs ship as a zip inside the bundle; those were unpacked afterwards, and `pack.json` records them in `inner_archives_unpacked`.
- `build_catalog.py`: rebuilds `catalog.json`. Run it after any import, then `gm packs index` so searches read a fresh snapshot instead of rebuilding it (about a minute on the full library, every call when the library is read-only).
- `build_collection_cards.py --only <pack-id>` validates collection and supported item cards before writing them.
  Modern Farm uses 32 px originals as primary files and records matching sizes as companions; GIF timing comes from
  the GIF. Curated compatible packs are recorded as `pairs-with` collection
  relations when their manifests are installed.
- `merge_collection_tags.py --only <pack-id-or-glob>` previews validated tag updates to existing collection cards.
  Repeat `--only` to select more packs and pass `--write` to apply the updates. Existing rights, style sets, previews
  and locked fields are preserved. Use this command to apply tag rows marked `merge_only`.
- `limezu_sheets.py <pack-directory>` writes private Modern Farm contact pages. Run
  `node packages/asset-cards/scripts/farm-animal-frames.mjs <pack-directory>` first for measured lineup frames, and
  `node packages/asset-cards/scripts/farm-composites.mjs <pack-directory>` for example farmer sheets and layer order.
  Tool sheets have a different grid and need animation-specific alignment.
- `preprocess_kaykit.py`: validates every canonical KayKit glTF or GLB, prefers glTF when both formats exist, and emits model cards plus standalone animation cards with target rigs and searchable clip metadata. Each card carries the layer-1 tags a name and a measurement can carry (`describe.description`, `objects`, `keywords`) and the measured texture sizes (`geometry.texture_sizes`, `max_texture_px`); a character lists the clips of every clip library that shares its rig, so search and `gm assets info` answer without opening a file. It attaches source variants and resources, renders thumbnails, per-pack lineups and paginated set-wide lineups per category (`derived/kaykit/lineups/`), writes a QA report (load failures, categories, texture budget, characters with no clip library, pivots, scale, missing variants and previews), and rebuilds the catalog and card index. Pass `--root <asset-library>` when the library is not at `assets-local/`; the root must already contain `packs/`.
- `preprocess_3d.py`: the vendor-agnostic 3D pipeline. It reads `packages/asset-cards/data/style-families.json` for each pack's `style_family`, `set` and creation-choice order, converts any model that ships only as FBX/OBJ/DAE/BLEND to a self-contained GLB with headless Blender (up to four at a time, each failure printed as it happens), then cards every canonical glTF/GLB with the measured 3D facts (triangles, bounds, footprint in cells, materials, rig id and clips), its thumbnail and its pack lineup, and rebuilds the catalog and card index. Run it through the managed image Python (`gm py -- -I scripts/assets/preprocess_3d.py`), which gives Blender's FBX importer numpy. Helper meshes (helper, cube, collision, `UCX_`, LOD1+, blockout, cobweb, skybox, camera) are left out of conversion and cards. For a pack installed from a `.unitypackage`, each FBX material is bound to its base-colour texture (from the Unity `.mat` slots, else `T_<name>_color`) as a 512 px copy, and the GLB lands in `.ogm-unity-glb/` so vendor files are never overwritten. Run it with `--dry-run` first to print the conversion plan, and pass `--only <pack-id-glob>` or `--pack <id>` to work one family at a time; `--skip-convert` cards the glTFs that already exist, `--scale` sets the source unit scale, and `--no-normalize` leaves a converted model where the vendor put it instead of standing it on Y = 0.
- `catalogue_previews.py`: draws the preview of every model, animation, font and texture that has none. Run it at intake for the new pack, or without `--pack` for the whole library, through the heavy slice. It takes the coverage report's own list of missing previews:

  ```
  node services/api/dist/catalog/preview-coverage-report.js assets-local --pack <pack-id> --missing > missing.jsonl
  gm py -- -I scripts/assets/catalogue_previews.py missing.jsonl
  ```

  Models go through `apps/web/tools/render-gltf.mjs`, which reads glTF, GLB, FBX and OBJ and draws the bones of a skeleton that has no mesh. `catalogue_stills.py` draws the rest: a specimen for a font, the picture itself for TGA, BMP, PSD, EXR and HDR, and the curves of a Unity `.anim` clip. The formats of one model share a drawing. A card gets it as `previews.thumb`, or `previews.specimen` for a font; reviewed and locked cards stay as they are. A file without a card is found by name (`thumbnails/file-<hash>.png`) and still gets no card. A second run goes on where the first stopped, and each asset that cannot be drawn is printed with its reason. Run `gm packs index` afterwards; for a pack that may not be redistributed, also `gm packs blocklist`. The whole library needs `NODE_OPTIONS=--max-old-space-size=8192` for the report, and rebuilds the card index when it is stale, so run `gm packs index` first.

- `blender_fbx_to_glb.py`: the Blender side of that conversion, run as `blender -b --factory-startup --python-exit-code 1 --python scripts/assets/blender_fbx_to_glb.py -- --input <file> --output <model.glb> [--scale 1.0] [--normalize] [--report <facts.json>]`. Blender runs on the operator's host: it is not a CI dependency, and nothing leaves the machine.
- `apps/web/tools/thumbnail-scene.mjs`: fetches local vendor references, builds deterministic card-backed specimen sheets, and renders 2D still/living dioramas. See [Thumbnail scenes](thumbnail-scenes.md) for the private output layout and commands.
- `apps/web/tools/thumbnail-scene-3d.mjs`: plans square glTF pack scenes and continuous 3D set showcases from 3D cards, then renders stills, H.264/GIF loops, sheets, and a manifest. See [3D thumbnail scenes](thumbnail-scenes-3d.md) for the private output layout and commands.

## Audio: carding every library and finding it by mood

Every music track and sound effect gets a C3 audio card, so a game build never has to listen to a file to choose it.
For collections whose licences allow local model processing, run:

```sh
.venv/bin/python -I scripts/py/audio/analyze.py --packs assets-local/packs       # measures + CLAP embeddings, one sidecar per file
.venv/bin/python -I scripts/py/audio/build_audio_cards.py --packs assets-local/packs   # the cards, validated by the contracts validator
gm packs index                                                                   # rebuilds index/cards.index.json and index/catalog-search.sqlite
```

`analyze.py` writes a sidecar next to nothing that ships (beats, sections, loudness curve, loop points, embeddings) and
`build_audio_cards.py` turns it into the card. Music cards carry `describe.moods`, `describe.genre`,
`describe.instruments` and `describe.game_fit`; sound-effect cards carry `describe.objects` and `describe.materials`
instead, never a genre. Both carry `audio.search_notes`, one line saying what the file is, and each collection card
carries `collection_info.search_summary`, one line saying what the library holds and which moods it covers — the
answer to "which pack has feet on gravel" before opening anything. Mood, genre, instrument and `game_fit` values are
the enums in `packages/contracts/schemas/asset-card.schema.json`; `scripts/py/audio/test_labels.py` fails if the card
step's label table and that schema drift apart.

For installed Sonniss GameAudioGDC packs, use the metadata-only card and listing tool on the asset host. Build the
Contracts validator first. The first command reports gaps for the selected packs. Add `--write` only after that review,
and run the write through the existing heavy-work wrapper.

```sh
pnpm --filter @ogm/contracts build
python3 -I scripts/py/audio/sfx_library.py --packs assets-local/packs --only 'sonniss-*'
~/.local/state/ogm/scratch/heavy-run.sh python3 -I scripts/py/audio/sfx_library.py --packs assets-local/packs --only 'sonniss-*' --write
gm packs index
```

The tool fills missing item cards from filenames, library folders, optional Filelist metadata, and local audio
measurements. It preserves existing cards and inherits the collection's recorded rights. Its per-pack `listing.txt`
groups the effects by library. The normal audio analysis and model-card passes skip these packs.

Search by the direction, not the pack:

```sh
gm assets search --kind audio --mood tense            # every tense track and effect, any pack
gm assets search --kind audio --mood calm --genre orchestral
gm assets facets --kind audio                          # moods, genres, instruments, game_fit counts
gm assets info <id> --json                             # the whole card, including audio.search_notes
```

`--mood` is all-of (a card must carry every mood given) and `--genre` is any-of, and an unknown value is refused with
the list of moods the cards use. Packs are purchased assets: analysis is local only, no model is trained on them, and
Sonniss and Synty audio never leaves the host.

### Style montages for the Sound step

The creation flow's Sound step offers a creator one tile per audio direction (a style and a mood) and plays one 60 s
montage per tile. `scripts/py/audio/style_montages.py` builds those files from the cards — one slice from each
`variation_group` matching the direction, crossfaded into `audio-styles/<style>-<mood>.mp3` — and logs the slices per
pack. Run it with `--dry-run` first to print the plans without encoding; the API's `/api/catalog/audio-styles` offers a
tile only where the contract lists the direction (`AUDIO_STYLES`) and the file exists, so a style whose audio is not
carded yet shows no tile. The montage is for the creator to judge the direction; the build's audio is still chosen card
by card. See `docs/research/audio-style-selection-2026-11-06.md`.

## Fonts: style categories and the faces a family ships

Measuring a font (`measureFont`, run on every font card at intake) records its `font.categories`, the New Game Fonts
step's filters: `pixel`, `handwritten`, `serif`, `sans`, `display`, `monospace`, `blackletter`, `condensed`. They come
from the font itself: its OS/2 class and PANOSE when the foundry set them, else its outlines (straight edges on a grid
are pixel; feet on the I are serif; ends tapering to points, or a lowercase that repeats the capitals, are display;
capitals off a shared baseline are handwritten), plus words in its name (Mono, Narrow, Fraktur, Hand). Each face also
records `italic` and its `weight`, or `weight_range` for a variable font.

```sh
gm assets fonts                              # every .ttf/.otf under packs/: family  categories  faces  toggles
gm assets fonts packs/kenney-fonts --json    # one family per line
```

A family offers the Bold toggle only when it has a face under weight 600 and one at 600 or more (a variable font whose
range spans both counts), and Italic only when it has both upright and italic faces. Duplicate copies of a face (a UI
kit bundling Kenney Future) are listed once.

Known limits: a pixel font drawn with fully rounded pixels, and a decorative face with no metadata, can land in `sans`
or `serif`; the vision tagging step can propose more.

Chequered Ink's All Fonts Pack is restricted to private, local-only use in this library. Eligible licensees have at most 20 employees and
USD 2 million in turnover, and may use it on up to 20 licensed units. Bundled use must discourage extraction (for
example with a permission notice); do not offer its glyphs for end users' commercial designs. The licence prohibits
sublicensing and AI training on the fonts or graphics containing them. Consult the bundled agreement for all terms.

## Drive inbox (`scripts/drive-sync/`)

`drive_sync.py` watches one shared Google Drive folder with a read-only service account. It waits until each drop (a top-level file or subfolder) has settled, downloads it into a fresh `inbox/quarantine/` folder, verifies MD5s, and tests archives for zip-slip, links, corruption and size limits without unpacking them. Then it writes `manifest.json` with strict default rights (`vision-input` only, private, no redistribution) and queues the drop. Setup and details are in `scripts/py/drive-sync/README.md`.

Every archive is checked for absolute and `..` paths before it is extracted. KayKit glTF/GLB cards and previews can be generated with `preprocess_kaykit.py`, and every 3D pack (including FBX-only Synty packs) is carded by `preprocess_3d.py`; the general importer below handles other supported library formats.

`@ogm/intake` polls the queue every 30 seconds. It records failed integrity checks as `blocked`, skips duplicate drop-id/MD5 sets, and runs the safe importer for valid drops. A Kenney drop is auto-confirmed only when its normalized `License.txt` exactly matches the SHA-256 whitelist in the licence table; vendor or CC0 keywords do not grant rights. Unknown licences remain `awaiting-license` and invisible to game search until a named human confirms them. The service status is `~/.local/state/ogm/intake/status.json`; it never moves or deletes quarantine or Drive files.

The `Maps` folder is handled by a separate intake loop so long model jobs do not delay ordinary pack intake. It reads the images out of the zips and VTT files where the listener checked them and unpacks nothing. It writes one record per layout (a floor or room of a place) with all its variations, and looks at one picture per layout. It keeps map originals and previews private, stores the collection under `inspiration/vtt-maps/`, verifies downloaded bytes, and runs the local tagger followed by `gm maps index`. A tagged map remains `awaiting-license` with `vision-input` permission only. Completed tag checkpoints are reused on later Drive revisions. Check the map loop's `maps-status.json` beside the ordinary status file and its `maps-tagged.json` receipt in the quarantine folder for progress.

Import a local directory or archive directly:

```sh
gm packs import <dir-or-archive> --id <vendor-name> --version <version> --vendor <vendor> --title <title> --source-url <url> --json
```

The metadata flags are optional: the importer detects the vendor, derives the title from the drop or ID, and records a source URL only when supplied.

The importer copies originals, preflights every archive member before extraction, performs one nested-archive pass, drops executables, writes cards and image thumbnails, and leaves unknown licences quarantined. Confirm a reviewed collection with:

```sh
gm packs import --confirm <collection-id> --license <SPDX-or-LicenseRef> --confirmed-by kevin --json
```

Confirmation recomputes effective rights from the licence table and makes draft/measured assets searchable. Run
`gm packs tag --kind <audio|map|model|sprite> --only <pack-id>` to add local-model judgments and previews. The command
requires effective `vision-input` rights, honors `local-only` processing, and restores prior card files if a worker or
schema validation fails. Human or vendor guidance in `pack.json` is copied to descriptive hints; it is not recorded as
a measured fact. Private collections write derivatives only below `private/previews/`.

### Taxonomy thumbnails

Confirmed game pack imports refresh taxonomy thumbnails after the cards are installed. If a refresh fails, `thumbnail_error` appears in the import result and in the Drive intake service log for queued imports. Fix the cause and rerun `gm packs thumbnails --json`. On the asset host, the job runs in `ogm-heavy.slice`. Repeat runs reuse the same content-addressed WebP files.

To use a capture from an owned game or scene, put the still in `private/catalogue-thumbnails/taxonomy-v1/captures/` and add an entry to `scenes.json` in the parent directory. Use the taxonomy path from the catalogue tree and list the current catalogue asset IDs visible in the capture so the API can check their rights. `capture` is the image's file name.

```json
{
  "version": 1,
  "scenes": [
    {
      "node": ["visual", "pixel-art", "example-family"],
      "capture": "example-scene.png",
      "assetIds": ["t1:example-pack/character@1", "t1:example-pack/tree@1"]
    }
  ]
}
```

Run `gm packs thumbnails --json` after changing the registry. A usable scene takes precedence over the 2×2 grid of representative previews selected by tag coverage. The report names nodes whose assets have no usable image.

To pre-generate the individual representative tiles used by the visual and animation browser, run `node services/api/dist/catalog/warm-browser-thumbnails.js <assets-root>` on the asset host through the heavy slice after rebuilding the catalogue index. It uses the same browser sample selection and private 30 KB tile cache as the API, and reports category paths and packs whose representative artwork could not be generated. Add `--cache-root <staging-root>` to generate the same cache entries in a separate private staging directory while reading the original library in place.

## Pinned tier-2 mirrors

List the approved git and npm mirrors, including their reviewed pins and licence mode:

```sh
gm packs sync --list
```

`gm packs sync kaykit`, `lpc`, `game-icons`, or `fontsource:<font>` fetches only the pinned public source into `~/Downloads/ogm-mirrors/`, verifies the commit or package version, writes `sources.json`, and imports the kept files as `t2:` cards. A real sync requires `--confirmed-by <human>`; inspect its network-free plan first with `--dry-run`. LPC share-alike items are excluded unless the operator passes `--include-sa`; GPL items and anything without a machine-readable licence are always dropped.

The command is operator-only: it refuses game repositories, `GM_JOB` jobs, and Aiur ticket workspaces. It never runs package scripts or reads provider keys. The underlying importer accepts `--tier 2 --license <SPDX> --license-map <json> --confirmed-by <human>` for the mirror handoff; normal local and Drive imports remain tier 1.

### Checking owned-pack updates

The asset watcher reads pack and bundle manifests from `OGM_ASSETS_ROOT` and checks supported public store pages without signing in or making model calls. Missing product pages and pages without a comparable version are reported as unknown; add verified public product pages to the private manifests. A dry run does not change state or send notifications:

```sh
node scripts/assets/version-watch/dry-run.ts <assets-local>
```

The host installer enables `ogm-asset-watch.timer`, a daily check with a randomized delay. Its service reads `OGM_ASSETS_ROOT`, `OGM_DATA_DIR`, `OGM_API_PORT` and `OGM_INTERNAL_TOKEN` from the API environment file. The installer generates `OGM_ASSET_WATCH_TOKEN` in `~/.config/ogm/env/asset-watch.env` with mode `0600`; the API and watcher both read it. Restart an already-running API after installing the updated unit so it reads this credential. State and screenshots stay private. Check `journalctl --user -u ogm-asset-watch` for failures; successful new-version notices appear in the owner's updates panel with the page text, link and screenshot. An unavailable or unreadable store page is not evidence that a pack is current.
