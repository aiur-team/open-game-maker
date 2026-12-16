# Asset taxonomy: catalogue and intake inventory

Date: 2026-12-11. This inventory describes the existing library and code, not a
claim that each proposed taxonomy level is already populated.

## Sources of truth

| Source | What it already contains | What it does not establish |
| --- | --- | --- |
| `catalog.json` | Pack ID, title, vendor, category, licence, version, collection-card path and declared asset-card count. | Individual assets, their look or subject, or a game approval. |
| `packs/<id>/pack.json` | Pack versions, extracted files and usage/ownership information. | A reliable visual style or view for every file. |
| `packs/<id>/collection.card.json` | The collection's kind counts, rights, description, objects, roles, settings, `style_family`, compatibility `set`, `pov_fit`, and sometimes previews. Fields can be inherited by asset cards. | A collection-level tag does not prove every item has that subject or view. |
| Individual asset cards | Stable asset ID, kind/subkind, source references, licence and rights, optional measured image/audio data, descriptions, moods, genres, previews, provenance and sometimes a compatibility set or view. | Many individual cards lack a subject, set, view, mood or genre. No absence should be silently interpreted as a negative tag. |
| `data/style-families.json` | Curated appearance families, compatibility sets and their pack memberships, including SmallScaleInt and KayKit. | The existing `isometric-2d` family is a perspective-based grouping, not a look. A set can include different finishes. |
| `assets.allow.json` and pack rules | Explicitly allowed IDs with actor and optional note; pack inclusions and asset exclusions. | A timestamp, source review card, or a distinction between “not yet” and “disliked”. An exclusion is not necessarily a dislike. |
| Atlas database and uncarded files | Catalogue assets that are loaded lazily or synthesized from extracted files. | They are not all present as ordinary individual card-index entries. |

`resolve.ts` intersects asset and collection rights and inherits licence,
`style_family`, `set`, `pov_fit`, settings and environments. Catalogue
projection also includes uncarded files and uses a separate, lazily queried
atlas. A backfill or count that walks only `CardIndex.cards` or only
`CatalogIndex.assets` therefore does not cover the whole catalogue. Texture
cards are also represented in the catalogue so they are included in the same
tree, asset pages and backfill as other visual assets.

## Intake and audio

`scripts/assets/build_collection_cards.py` builds collection metadata from
pack manifests, the licence table, `collection_tags.jsonl`, curated style sets,
and pack-specific readers. Its readers may create individual cards from local
file names, headers and manifests. Before this migration, `smallscaleint.py`
wrote `isometric-2d` plus the `smallscaleint` set; some
collection tags also carried that family while explicitly listing top-down
views. The builders now retain the set and, where all sprites share an
unambiguous view, `collection_info.drawn_view`, without writing the old
family. An individual sprite's view overrides the collection default. The
catalogue keeps a derived legacy style alias for existing game selection; the
taxonomy itself uses the compatibility set and view facet. The taxonomy
converts an old isometric label to a pixel-art
view only when no explicit sprite view or conflicting pack view exists.
Existing locked source cards remain source evidence; the versioned taxonomy
assignment is the migrated representation. The old SmallScaleInt generator
also defaulted to `iso` for its explicitly top-down packs. The migration
corrects that generator's records using the pack's top-down name and tool
provenance, without changing a human-authored view.

Audio cards contain stable IDs and can carry subkind, duration, mood and genre.
`services/api/src/catalog/waveforms.ts` calculates bounded peaks from local
audio, caches them by source-file revision, and exposes them on request;
`waveform-backfill.ts` can precompute the same cache. It does not require raw
audio to be uploaded for tagging. A missing or inaccessible source and an
unavailable decoder remain separate from a valid flat waveform. Cover art is
not guaranteed for every audio item; a deterministic fallback is needed when
there is no suitable licensed image.

## Fields to derive or supply

- **Type and audio category:** use the card kind and subkind. Preserve
  `ambience` rather than collapsing it into SFX for the taxonomy. Leave an
  unknown subkind unclassified.
- **Look:** use measured or explicitly tagged appearance. Do not infer pixel
  art solely from a 2D file or a camera. The curated `hd-rendered` keyword
  takes precedence over `image.pixel_art`, which also means nearest-neighbour
  filtering and appears on rendered HD tiles. A model rendered in a pixel
  finish belongs to that finish when its metadata says so, regardless of source format.
- **Style family:** use an explicit compatible style/set assignment or curated
  pack membership, including generated assets made to fit that set. A missing
  assignment remains unknown; an artist name alone is not proof of a style.
- **Content:** use asset-level kind, subject and role evidence; inherited
  collection subjects are candidates for review, not proof that every item is a
  character or monster. Known monster subject tags identify monsters without
  assuming that every enemy role is a monster. Atlas sprites use their own
  exact subject rather than assigning every icon to the same content node.
- **View and camera:** use a 2D asset's explicit `drawn_view` for the hard
  isometric, top-down and side facets, or an unambiguous legacy isometric
  label as described above. `pov_fit` expresses compatibility, not necessarily
  what was drawn; it alone cannot prove the hard view. For 3D it
  describes camera choices and must not become a style-family level. Unknown
  views do not pass a hard filter. Front and three-quarter views count as known
  coverage even though the three hard filters do not include them.
- **Licence:** expose the resolved licence and keep the existing rights
  intersection. A licence label alone is not a grant of in-game use.
- **Game state:** read the game's allowlist and pack rules, with exclusions
  taking precedence. Recording an explicit dislike, timestamp, note and source
  card needs a persisted game-owned decision record; it cannot be reconstructed
  from the present allowlist without inventing history.
- **Audio appearance:** generate or reuse waveform peaks at intake, and use
  available cover art or an explicit fallback visual. Tag by asset ID; do not
  upload raw audio to a tagging provider.

Existing metadata comes first. Vision may fill genuinely missing visual fields;
paid tagging must wait for a spend decision. Generated or inferred fields need
their own provenance, and a missing value must remain distinguishable from an
affirmative classification.

## Backfill and coverage

After building `@ogm/asset-cards`, run
`node packages/asset-cards/dist/taxonomy-backfill.js <assets-root> <new-output.sqlite>`.
The output is create-only and stays in the local library. It contains one
assignment per browseable asset, including the lazy atlas. The report gives
assigned and eligible counts per level or facet; their difference is unknown
coverage. A changed card, pack manifest, extracted tree or atlas during the scan
prevents publication. The report also records card validation errors, and the
command reports the incomplete counts without publishing a database if any exist.

The game-scoped `/api/v1/games/<game-id>/assets/taxonomy` endpoint returns
counted nodes and facets. Its `/assets` child accepts a complete pack-branch
path (`type`, `pack`, and the appropriate visual or audio levels) and returns
bounded pages using the same scope, decision state, view, camera and licence
filters. A cursor is invalidated when the branch, game selection, catalogue
generation, style-family registry or atlas database revision changes.

Inside a game workspace, `gm assets allow --decision <id> --json` reports the
effective allowed, not-yet or disliked state and any matching decision's
timestamp, note and source card. An inherited pack choice is resolved using the
same exclusions as the API.

## Current library sample

On 2026-12-11, the local `catalog.json` listed 685 packs, and all 685 listed
collection cards could be read. These are **pack-level** counts, not asset-level
coverage: 673 collection cards had a `style_family`, 184 had a `set`, 337 had
at least one `pov_fit`, and 464 had a description. Fifty-eight used the legacy
`isometric-2d` family. The catalogue declared 314,190 asset cards across packs;
that declared total is not the number of all browseable assets because the
catalogue also synthesizes uncarded files and lazily serves the atlas. A full
backfill must report its own asset-level denominator and unknown counts for each
level and facet, rather than presenting these pack counts as coverage.

## Backfill coverage

Run on 2026-12-14: 2,058,224 assets assigned (1,911,531 visual, 146,684 audio,
9 other), no card validation errors. 1,409,404 of them are atlas sprites. The
output is `assets-local/experiments/taxonomy-2555/backfill-v5.sqlite`.

| Level or facet | Assigned | Eligible | Coverage |
| --- | --- | --- | --- |
| Type | 2,058,224 | 2,058,224 | 100% |
| Licence | 2,058,218 | 2,058,224 | 100.0% (6 unknown) |
| Look | 1,911,339 | 1,911,531 | 100.0% (192 unknown) |
| Style family | 1,854,844 | 1,911,531 | 97.0% |
| Content | 1,588,443 | 1,911,531 | 83.1% |
| 2D view | 322,775 | 1,868,366 | 17.3% |
| 3D camera | 10,844 | 43,165 | 25.1% |
| Audio kind | 47,016 | 146,684 | 32.1% |
| Audio mood or genre | 2,391 | 146,684 | 1.6% |

Largest gaps:

- **Audio kind:** 99,668 files are unclassified; 999 of 1,000 sampled have the
  subkind `voice`, which Music, SFX and Ambience do not cover.
- **2D view:** atlas sprites (1,409,404) have no drawn view. Of the remaining
  136,187, the LimeZu Modern Interiors and Exteriors packs account for 93,298:
  their collection cards give `pov_fit: topdown` but no `drawn_view`.
- **Content:** 323,088 unclassified, led by SmallScaleInt sprite packs whose
  collection cards list several roles.

No paid tagging was run.

The run fails if the library changes under it. It ignores the atlas
`-shm` file and each pack folder's own timestamps, which change without any
asset changing.

## Related work

#1504 defines the catalogue and per-game allowlist. #2517 added on-demand and
backfilled waveforms. #2520 addressed catalogue load, pagination and thumbnail
handling. #2538 describes the shared browser and the requested style-first
navigation. This ticket supplies metadata and navigation data, not a redesign
of those screens.
