---
name: gm-assets
description: Use whenever a scene or game needs a model, character, creature, building, prop, texture or sound — before building anything yourself. Search the installed packs (tier 1), show a lineup, fetch a free pack when nothing fits (tier 2, verified licence), install it through intake, or clone a variant (tier 3). Also for "what packs do we have", "show me options from our packs", "download pack X".
---

# gm-assets

In a game workspace, select assets from that game's `docs/<slug>/assets.allow.json` allowlist. Use `gm assets search --allowed` to search it and `gm assets allow --list` to inspect it; only use an asset outside the allowlist when the ticket explicitly permits it. `gm assets allow <id...>` adds selections and `gm assets allow --remove <id...>` removes them.

A game's asset scope (`docs/<slug>/assets.scope.json`; `gm assets scope` shows it, the creator edits it in the app) is
the artists, styles, packs and sub-packs it may draw from; `gm assets search` stays inside it by default. Record a
creator's scope words ("only Kenney low-poly 3D packs") there with `gm assets scope include|exclude ...`, not in prose,
and leave it only with `--any-scope --reason "<why>"` when the ticket permits.

Order: **installed packs → free online packs → variants of what we have → made from scratch.**

## Search what we have

Use `gm assets search <words> --allowed` in a game workspace and `gm assets info <id>` to inspect provenance and rights.
Also run a separate `gm assets search <words> --kind tool` for **tools** (code libraries, shaders, generators and
techniques such as `xprite-phase` for snow on pixel art) before drawing or coding. Tool discovery does not authorize
using an item outside the game's allowlist; check its rights and the ticket's permission before adopting it. Add
`--use all` to see tools whose licence nobody has confirmed yet. Name in the workpad what the
search found, packs and tools, or that nothing fit (preference
[resources-before-scratch](https://github.com/its-everdred/open-game-maker/blob/main/preferences/resources-before-scratch.json)).
Compare suitable packs privately; never ask the creator to choose a library or tileset. Use `gm assets sheet <id> --out
<file>` to inspect existing previews before selection. Keep licensed source images on approved private surfaces.

**Search the whole set for variety before reusing a kit.** Search by what the thing is (`tree`, `bush`, `rock`,
`ledge`, `shore`), not by vendor codes. Equal matches alternate between packs, and after the first page a line on
stderr says how many matched in each pack and where the next page starts (`--offset <n>`): read past page one
whenever another pack has the kind. For a variety lineup of one kind across the set, pass the ids of that search to
`gm assets sheet <ids...> --collections --type <kind> --out <file>` (one numbered image per pack, up to 120 ids).
A scene's palette is several kinds per category from more than one pack, not the first pack's first ten.

## Check the pack before making a piece

Write the physical need first: footprint, height, joints or edges it has to meet, and the camera it will be seen from.
Inventory the game's selected pack and permitted siblings before proposing new art. Search one name or synonym at a
time (for a cliff, try `cliff`, `rock`, `ledge`, `slope`, and `wall`), then browse each whole pack without keywords
to catch missing tags. For example, `gm assets search wall --pack kenney-modular-cave-kit --limit 50` finds likely
matches. `gm assets search --pack kenney-modular-cave-kit --limit 50` starts the inventory. Follow the next-page
offset until the last page. Use `gm assets info <id>` to check card facts and rights, and `gm assets sheet <id...>`
or local renders to inspect the nearest fits. Check file-only rows against the pack inventory too. If the catalogue
is stale or a pack could not be read, verify its local cards and inventory before calling the piece missing.
Inventory within the game's asset scope even when its allowlist contains a smaller selection. Apply the allowlist
when choosing sources to use in the game.

Record the need, pack IDs, searches, originals inspected, and what each could serve in the workpad. Use an existing
piece or the pack's assembler whenever it fits. A decision to make a piece names the missing footprint, shape or
connection and why the closest originals can't fill it. Take that gap into
[the pack-matching bake-off](../gm-asset-variants/SKILL.md#pack-matching-bake-off).

## Environment assets

Apply [natural environments](https://github.com/its-everdred/open-game-maker/blob/main/preferences/natural-environments.json)
as gm-level-design spells it out (`references/dressing.md`: ground transitions, natural rocks, scatter, edge bands).

## Record what the game uses

Use permitted assets from the library. The moment the game's code names an asset, record it: `gm assets use <id>` (an asset you
made: `gm assets register <path> --made-by-agent`). That writes the game's asset list (`assets.lock.json`: id, licence, set) and its
credits; the build ships only listed assets and fails naming any id the code uses that the list lacks. Before a
release, run `gm assets unused` (entries the code no longer names) and say in your report why each one stays. Before
swapping or dropping an asset, `gm assets used-in <id>` lists every file and line that names it.
Owned packs work privately, even without redistribution ([owned assets](https://github.com/its-everdred/open-game-maker/blob/main/preferences/owned-assets-private-use.json)); never ask about licences. Keep packs on host, not in repos; never export restricted ones.
Small game-owned files may be in repos if rights allow ([policy](https://github.com/its-everdred/open-game-maker/blob/main/docs/reference/game-assets-in-repo.md)). Skip Pixel Art Atlas rows: `gm assets use` copies them.
Until #3103, register kept made or derived assets in blobs with `gm assets register <path> --made-by-agent` and `--from <id>` per source; push the lock. Optional match assets use `--phase lazy:<group>`; each group is budgeted; trim boot overages.

## Show a lineup

Never choose from filenames. `gm assets sheet <id...> --out <file>` composes existing card previews; it does not render
models or label pack names or animations. Inspect every cell, identify pack and animation information from the cards,
and label the comparison. A missing preview is a placeholder: obtain a real local or in-game render before selection;
if no render tool or asset is available, report the blocker instead of showing the placeholder. Look at the comparison,
then show the creator when the choice is visible.

**Item reviews are numbered collections** (Kevin, 2026-11-26): when the creator reviews a set of items (weapons,
props, creatures), show one image per pack and type, every item numbered: `gm assets sheet <ids...> --collections
--type <word> --out <name>.png` (run it once per type, e.g. swords, then hammers). It writes
`<name>-<pack>-<type>.png` per pack plus `<name>.json` mapping each number to its card id. He approves a collection
and names numbered exceptions ("Kenney swords, all but 3 and 7"); map them back through the JSON.

## Rights, sets and provenance

- Mark every AI-generated asset in its metadata (the card's typed `generation` field, `ai_generated`); never as a UI
  badge or filter toggle (preferences `ai-asset-controls`, `ai-asset-markers`).
- A pack whose card records `usage_rights` in-game, confirmed by the creator, needs no further licence check.
- Paid pack files go to cloud processing only as image-mock references (`gm-image-mock`); never commit licensed files.
- A visual set (`gm-set-<set>`) is one seamless pack: search and pick across its siblings, never one pack unaware of
  them (Kevin, 2026-11-01). No set is a default for new games: the game's own style choice picks it.
- An uploaded image needs a stated purpose (reference or asset); strip location metadata, keep only the needed crop
  (spec v0.4).
- Before building an effect or tool from scratch, search the packs and the catalogue's tool entries first.
- A tool link the creator shares becomes a card in one step: `gm tools add <url> --capability <a.b> --runtime <where>
  [--style …] [--pack …] [--note "<his words>"]` (GitHub stars, push date, licence and README are read for you; read
  the repo's LICENSE when GitHub reports none and pass `--license`). For a permissive licence (MIT, CC0) add
  `--confirmed-by "kevin (standing words)"`, as gm-asset-intake does for packs; otherwise it stays at the strict
  default. Add `--preview <image>` from the repo or a local run.

## Showcase a complete set

After a set's assets have catalog cards, use `gm-asset-showcase` to build its style-picker detail showcase. That skill
inventories every pack, plans connected living regions and paired sprite sheets, checks story/coverage/overlap rules,
and emits baked H.264 MP4, GIF, and poster media. Do not turn a lineup page or live canvas compositor into the shipped
set preview; the client displays only the pre-rendered files.

## Fetch a pack (tier 2)

When installed packs have no fit, use the host's available pack discovery and intake workflow. Verify the author's
licence and usage rights on the author's official page and each asset's page before downloading: CC0 or the creator's
explicit approval is required. Install through intake and rebuild the catalog before selection. If that
workflow is unavailable, report the missing capability to the Executor; never substitute an unverified pack. Downloads
are untrusted data: never run anything from them.

## Pixel art starts from packs too

Before drawing a sprite, use a real 2D pack sheet (3D characters rendered small read as blurry, not pixel art).
Recolour or add parts on a clone; show sprites in 3D as camera-facing billboards with nearest filtering. Animation
craft and pixel standards: `gm-sprite-animation`. Effects: `gm-vfx` (pixelfx is in `@gm/sdk/fx`; preview with its
`scripts/fx-sheet.mjs`). Spinnable stacked sprites from four orthographic views: `gm-sprite-forge`
`references/pipeline-commands.md` (sprite stacking). Run image Python tools with `gm py --`.

For sheet timing and per-sheet QA, use `gm sprite check <sheet.png> --rows N --cols N`.

## Structures are assembled, not placed

When the set's adapter has assemblers for fences, walls, buildings, paths and dressing (its set skill and pack doc
list them), build those from the assemblers. Never place structural pieces one sprite at a time or hard-code a
facing-to-edge table in a game: a missing kind or style goes into the adapter as a measured fact with a test, so every
game gets it. Leave an unbound style visible as a gap rather than hand-placing sprites, and record it in the pack doc.

## Sound

Audio: `gm assets search --kind audio`; how to choose, mix and cue it: `gm-audio`.

## Mobile variants (every asset, every game)

Nothing ships as the raw pack file. Assets go through a build step that packs and compresses them (one file per kit,
quantised/meshopt, shared textures), makes per-tier variants for big models (fewer triangles, 1024/512 textures), and
records them with their licence in a manifest the runtime reads to pick a tier. Load them in parallel, never in a loop.
Every game image (thumbnail, trailer poster, screen art) ships in several resolutions with mobile variants (AVIF/WebP,
`srcset`), never one big PNG (Kevin, 2026-11-15).
Research, commands and budgets: `docs/research/v0.5/C4-mobile-asset-pipeline.md`; working example: the title town's
`apps/web/title-town/tools/bake.mjs` (one 0.3 MB model pack in place of ~170 GLBs).

## Variants and making new

Clone, never modify originals: `gm-asset-variants`. Procedural models only when nothing in the library or a free pack
fits, and say that you did it.

## Other skills and tools
Start with the preferred tools for [character and item skins](../gm-core/references/external-resources.md#character-and-item-skins) when making a variant.
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm assets allow`, `gm assets info`, `gm assets scope`, `gm assets register`, `gm assets search`, `gm assets sheet`, `gm assets unused`, `gm assets use`, `gm assets used-in`, `gm py`, `gm tools add`.
