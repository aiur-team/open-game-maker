---
name: gm-map-inspiration
description: Load for every map, level, dungeon, camp, town, room network, or terrain build. Searches the private inspiration maps agent-side, derives a new game-owned layout from one, and renders it only with the game's chosen visual set; gm-level-design then makes it play.
---

# Map inspiration

Map-source selection is agent-only. Never ask the creator to choose a map source, map pack or tileset. The creator may
choose player-facing consequences such as biome, landmarks, density, route shape, scale, and how exploration feels.
Translate those answers into search facts yourself. Settings built without a source layout came out as scattered props
with no readable shape (the first camp, 2026-11-24); every setting ticket starts here.

## Read first

- The game spec's biome, features, scale, world structure, progression, spawn, goal, and accessibility needs.
- `gm.lock.json` for the game's chosen style family and set. That choice owns the rendered tileset.
- The relevant set skill and adapter, and the game-owned design files that define maps or levels.

## Search

1. Search **all inspiration collections** with `gm maps search --maps`. Never filter by the game's style family, set,
   pack, or vendor. Run at least three queries and keep each in the workpad: one plain-words query
   (`gm maps search --maps "forest camp clearing stream"`), one faceted (`--biome forest --scale battlemap --flow loop`),
   and one by a feature the play needs (`--feature bridge`, `--feature water`, `--secret`). Facet values:
   `--scale battlemap|building|settlement|region|world`, `--flow linear|branching|hub-and-spoke|loop|maze|open`,
   `--grid square|hex|none`, `--size tiny…huge`, repeatable `--biome` and `--feature`; `--rooms 3-5`, `--loops N` and
   `--levels N` only match rows with a layout graph. Two private sets answer together: drawn plans from map-making
   software (dungeons, buildings, towns, regions) and illustrated battle maps (single places seen from above, with day,
   night, season and event versions). Compare candidates from both. A row stands for one layout; `other_variations` says
   how many more versions it has, and `--variations` lists each one (`--variations harbour night`).
2. Read the warnings. "CLIP search unavailable" means text ranking only: widen with synonyms (camp, bivouac, clearing,
   glade). An empty result on `--rooms` or `--loops` usually means no row has a graph yet, not that no map fits: drop
   those flags and filter by eye. "no map index yet" means run `gm maps index`.
3. Shortlist 3–5 rows. Open each row's private thumbnail (the preview path in the row) and judge the layout against the
   play needs: route shape, loops, a landmark spot, encounter spaces, edges. Keep source images private; Kevin's
   licensed maps may be shown to Kevin on private review surfaces only. Never publish a source preview or expose ids,
   packs or paths to the creator. The illustrated battle maps have an unknown licence; the owner allows them
   as inspiration and as pictures in this instance's own games, which only signed-in family and friends play (a tabletop
   game's board, for example). They never go into a public repository, a public page or trailer, or an outside service
   (image generation included).

## Put an illustrated map into a game

An illustrated battle map `t1:vtt-maps/<layout>/<version>@v1` has a game copy `t1:battle-maps/<layout>/<version>@v1`
of at most 2048 px. Find it with `gm assets search`, take it with `gm assets use`. The lock entry and the built manifest
carry `meta.sprite.grid`: `cols`, `rows`, `cell_px` and `origin_px`, so a piece on square (x, y) is drawn at
`origin_px + (x, y) * cell_px`. With `cut_off` the picture goes on past the last whole square, to the right or below.
Most copies bring a companion file `<version>.board.json` (`files` in the lock entry) with `walls`, `doors` and `lights` in
squares, for sight and movement; `left_out` means that the source's walls do not lie on the picture. The build does not ship
it: read it when you make the level, and draw the walls on the picture once to check them.
The phone build allows textures of 1024 px, so load a map after boot: give the lock entry `"phase": "lazy:map"` and set
`"assetBudgets": { "lazy": { "map": { "maxTexture": 2048 } } }` in `gm.manifest.json`.

## Get the graph

- Rows with `from: "spec"` and a non-null `layout_id` (see `--json`): `gm maps info <map-id> --json` returns the
  validated graph (rooms with polygons and functions, typed connections, `one_way`, features, loop and secret counts).
- Rows without a graph (`from: "card"`, all of them on 2026-12-02): transcribe the topology yourself from the thumbnail
  into the game's layout record: rooms or areas, connections and their kind (door, opening, bridge, stairs, one-way
  drop), where landmarks and features sit. Mark `"from": "vision"` in its `source`. Topology only; no pixels, symbols
  or text from the map.

## Derive a game-owned layout

For a derived layout, inspiration supplies topology, not content or art. Resize, mirror, reorder, combine, or omit rooms and routes as the
game needs, and add what the source lacks (a loop, a shortcut, a landmark, a rest space). Write the result as
`design/layouts/<scene>.layout.json` with every transformation listed, then follow `gm-level-design` to check it with
`gm maps check`, block it out, dress it and verify it. If the derived graph still matches the source room for room,
it is traced, not adapted: change it until the game's own needs show.

## Render with the chosen visual set

Search compatible render material with `gm maps search --tilesets --type <style-set>` plus the derived map's biome,
features, and grid. If the exact set has no row, use the selected style family's adapter or variant workflow; do not use
the inspiration source's art and do not ask the creator to pick a different tileset. Escalate an unreachable required
set to the Executor as an asset blocker.

Use the set adapter for tiles, props, collision, terrain, and dimensions (its set skill and pack doc). Dress the layout from the whole set, not the approved kit alone: search each category by kind across the set's packs before placing (`gm-assets`, "Search the whole set for variety") and record the palette in the workpad. A layout from a tabletop dungeon may become a 3D dungeon, a platform route,
or a top-down room graph; only its abstract spatial relationships carry over. Ground, dressing, boundaries and stones
follow the [natural environments](https://github.com/its-everdred/open-game-maker/blob/main/preferences/natural-environments.json)
preference as written out in `gm-level-design` (references/dressing.md).

## First-map gate

The scaffold's **first map** is not done until a test build generates it from a selected inspiration layout and the
chosen visual set. In the game-owned layout record keep the source layout id (or the map card id with
`"from": "vision"`), every transformation, and the tileset card id. Do not record an image path or copy an
inspiration file.

Before handoff:

- `gm maps check` passes: spawn-to-goal reachability, every required room and landmark, no soft-lock, every key
  before its lock, and any promised loop, secret, lock, or alternate route.
- `gm verify scene <game> <scene>` has no unexplained finding.
- Run the game's `gm build`, `gm test`, and `gm run` gates and inspect the generated first map through gm-verify.
- Confirm the build manifest contains only assets allowed in-game and no inspiration image or source-map file.
- The workpad lists the searches, the shortlist, the choice and why (the hourly pass audits it).

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § Maps and levels](../gm-core/references/external-resources.md#maps-and-levels).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm build`, `gm maps check`, `gm maps index`, `gm maps info`, `gm maps search`, `gm run`, `gm test`, `gm verify scene`.
