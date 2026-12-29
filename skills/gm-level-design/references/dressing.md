# Ground, dressing and natural distribution

Applies the creator's
[natural environments](https://github.com/its-everdred/open-game-maker/blob/main/preferences/natural-environments.json)
preference (core #1580): smooth ground transitions, forest-path-level detail, dense irregular wooded boundaries, a
dressed off-map, natural stone clusters. Numbers marked "house" are starting values to tune against the creator's
approved scenes, not constants.

## Draw order (one pass per layer, bottom up)

1. **Terrain.** One terrain id per cell, drawn by the set's autotiler; never hand-pick edge tiles.
   - The set skill and pack doc name the set's autotiler (a dual-grid terrain map layered by priority, a 47-case blob
     mask, …). Paint paths 4-connected: a one-cell path that only touches diagonally reads as separate pieces.
   - No autotiler for the set: stop and raise it as an adapter gap (`gm-assets`, pack-adapter.md); do not ship hard diamond seams.
2. **Decals** on matching terrain: tufts, pebbles, leaf litter, worn-path and mud grime. `TerrainMap.decals()` places
   seeded tufts only where all eight neighbours share the terrain; add grime decals where a route meets grass.
3. **Small scatter** (flowers, mushrooms, twigs, stumps): non-blocking, `floor`/`decor` layer.
4. **Mid props** (bushes, rocks, logs, crates): some solid.
5. **Tall props and trees**: depth-sorted sprites, solid at their origin cell.
6. **Overlays**: canopy shadow, cloud shadows, light (gm-hd2d).

Playable room props follow the separate [purposeful room dressing](scene-dressing.md) budgets; the natural scatter and boundary densities below do not override them.

## Natural distribution

- **Spacing plus density.** Natural placement is blue noise (a minimum spacing) modulated by a low-frequency density
  field, never uniform random (reads as static) and never a grid. Sample density with `createNoise` / `fbm` from
  `@gm/sdk/proc` at a scale of roughly 6–12 cells per blob (house), then place with a per-species minimum spacing.
  Use the set's scatter assembler (SmallScaleInt `scatter`, KayKit `scatterKit`, LimeZu `scatterProps`; any other set:
  `scatterFootprints` from `@gm/sdk/proc`) for seeded, clustered placement denser near the boundaries; pass paths,
  entries, doors and every structure cell as avoided cells.
- **Clusters by size.** Group in odd counts (3, 5, 7) of one large, two or three medium, several small, overlapping
  their footprints slightly; a lone large prop gets small satellites at its base.
- **Species mix.** In any 5×5-cell window of forest, at least three distinct tree or bush species and no identical
  sprite in two neighbouring cells (house). Rotate through every facing the card offers.
- **Stones.** Irregular clusters of 2–6 with pebbles and a tuft at the base; never square-edged tile stones in rows.
  Search other tilesets, then other installed packs; 3D rocks in pixel art go through the pixel finish
  (`gm-sprite-forge`) and stay crisp (preference `pixel-finish`).
- **Random rotation per instance.** Every scattered instance (rubble and detail tiles, rocks, props, plants) gets its
  own rotation, seeded by its cell so it is the same on every load; tiles use quarter turns, and two side-by-side copies
  never face the same way. Add a small flip or scale variance where the renderer handles it cleanly. One model at one
  facing reads as clones (creator 2026-12-10, Goblin Cellar rubble).
- **Mountains and cliffs.** Match the creator's reference (preference `mountain-scenery-reference`):
  `docs/design/ux-canvas/project/assets/scene-390x844.jpg`, overlapping Kenney Mini Forest `rocks-high` formations of
  varied width and yaw rendered in-engine (open-games `games/goblin-cellar/src/forest-cliff.ts` at 1e0040a60); put
  your still beside it in the round.

## Wooded boundaries and off-map (house bands)

| Band | Where | Fill |
|---|---|---|
| Edge | the last 1–2 walkable cells | sparse scatter, 15–25% of cells, bushes and young trees, never a line |
| Wall | 2–4 cells past the collision edge | dense, 60–80%, mixed species, irregular outline (offset each tree 0–1 cell) |
| Off-map | everything visible beyond | fbm-driven clusters from 40% to 90% with sparser clearings, so the screen never shows bare ground or empty canvas |

Collision keeps players inside regardless of the trees; the trees only have to read as a barrier.

## Paths

- Break both path edges with tufts or flowers that overlap the edge every 1–3 cells; add worn grime where the path is
  busiest (junctions, doorways).
- Paths lead somewhere visible (a landmark, a doorway, a light); a path into a wall of trees is a lie.
- Lush detail beside paths (the forest-path scene standard): bushes, ferns, flowers, stumps in the first 2 cells.

## Story in the set

Each area carries one readable vignette that answers "what happened here" (a collapsed cart and scattered crates, a
cold campfire with a bedroll): environmental storytelling (Harvey Smith and Matthias Worch, GDC 2010). Keep it off the
critical path's collision and in the light.

## Check

- `gm verify scene <game> <scene> --min-density <n> --overlay scene-findings.png` (structure, overlap, routes and
  props per 10 floor cells; default 1, a forest edge wants far more). Fix findings; `--allow` only a listed limitation.
- `gm scenery render --out scenery.png` for a still without a build, then gm-verify captures, then the
  `gm-verify/setting-checklist.md` items with evidence.
- Look at the frame squinting (or at 25% scale): the route and the landmark must still read.
