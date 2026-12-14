---
name: gm-set-smallscaleint
description: Load when gm.lock.json names the smallscaleint set and the game uses its isometric adapter.
---

# SmallScaleInt set route

Confirm `gm.lock.json` has `set: "smallscaleint"`. Inspect chosen cards with `gm assets info`, search with
`gm assets search <kind> --set smallscaleint` (tiles carry kinds and looks: `references/packs-and-looks.md`), and
compare candidates with `gm assets sheet`. Fetch one implementation pattern at a time with `gm docs pattern <topic>`.
Pack doc (measured style, gotchas, learnings; read first, add to it): Open-Games `docs/packs/smallscaleint.md`.

## Adapter exports

| Export | Use |
|---|---|
| `conventions`, `vocabulary`, `layerForCategory` | verified grid, direction, footprint and sequence facts; action role to sheet sequence |
| `createSpriteActor`, `facing8` | eight-direction sheet binding over plain state |
| `IsoMap`, `isoToWorld`, `worldToIso` | Tiled isometric layers, wall collision, depth; 2:1 projection |
| `TerrainMap`, `renderTerrain` | dual-grid 16 ground transitions layered by priority, brush paint/undo |
| `edgeRun`, `building`, `path`, `scatter`, `assemblyMap` | fences, walls, buildings, stepping stones, natural dressing |
| `paletteFrom`, `validatePlacement` | card-derived editor prefabs and placement checks |
| `smallScaleIntSceneAdapter` | scene-document facings, placement, snap, layers and brushes |
| `sceneToIsoMap` / `isoMapToScene` | scene document ⇄ the Tiled map `IsoMap` reads |

## Scenes are scene documents

Build every map as a scene document, never as a TypeScript map: the map maker opens scene documents, and Kevin's edits
to one come back to you on the next pull. Start one with `gm scene pull <game> <scene> --pack smallscaleint`, fill
its `doc` (`smallScaleIntSceneAdapter(cards).emptyScene(...)` gives the layers and `bounds`), and save it with
`gm scene push`. Put each piece on its layer as a tile keyed by cell (`"x,y"`) with a facing the adapter offers for that
asset; set `props.solid` only to override the layer default (walls block, the rest do not). Spawns are objects on the
`spawns` layer named `spawn-<id>`, posed in cells. The game loads `scenes/<scene>.scene.json` and draws it with
`new IsoMap(sceneToIsoMap(head.doc))`. Moving an old TS map: run its Tiled JSON through `isoMapToScene` once, push
the result, and delete the TS map.

Plan the layout before placing anything (`gm-level-design`). Ground is one terrain id per cell drawn by `TerrainMap`
and `renderTerrain` (dual-grid, layered by priority; paint paths 4-connected); fences, walls, buildings, paths and
dressing come from the assemblers (`gm-assets`, "Structures are assembled, not placed"). Check the placed scene with
`gm verify scene <game> <scene>` before any capture.

Rows and per-frame folders are pack facts; do not infer them from file names in game code. Loop locomotion and idle
sequences; treat impact, use, and defeat sequences as one-shot-and-hold when the card says so. Keep shadow variants
consistent within one actor. Pieces taller than a cell are depth-sorted sprites, not floor tiles.

## Cards

| Need | Topic |
|---|---|
| stable overlap | `iso-depth-sort` |
| motion facing | `eight-direction-facing` |
| tile walls | `wall-collision-from-tiles` |
| terminal poses | `one-shot-and-hold` |
| isometric control | `iso-movement` |
| ambient motion | `wander-flee` |

The game still chooses roles, input actions, speeds, behavior, combat, inventory, UI, and story.

## Other skills and tools
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm assets info`, `gm assets search`, `gm assets sheet`, `gm docs pattern`, `gm scene pull`, `gm scene push`, `gm verify scene`.
