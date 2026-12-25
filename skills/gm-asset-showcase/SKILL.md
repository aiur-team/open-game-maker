---
name: gm-asset-showcase
description: Load when an asset set needs a style-picker showcase or review reel. Produce pre-rendered dioramas with synchronized sprite sheets, or edit camera fly-throughs of authored 3D demo scenes into a trailer per style family. Respect installed cards' rights and keep private outputs in the asset library.
---

# Asset-set showcase

Keep source cards, scene data, frames and media under ignored `assets-local/` or in a scratch directory. Preserve each
card's usage rights and local-processing limits. Check previous creator verdicts with `gm options check` before showing
a choice again. For a game's card logo and thumbnail, load [gm-game-card](../gm-game-card/SKILL.md).

## Authored 3D scenes

For an environment pack with a supplied demo scene and a trailer brief, use the [authored scene workflow](references/authored-scenes.md).
Capture one static and one moving camera per pack and edit one trailer per style family. The camera leads the tour.
The scene's own characters may appear as set dressing. Apply the authored scene review checks in that workflow.

## Sprite showcase inputs

Build one compact living world. One walking hero follows a closed route through small stories while characters,
animals and props do legible things. A synchronized sheet track shows 24 other assets for each stop.

The set id; the catalog card index (`cards.index.json`); the style family; the asset-library root; a scratch project
directory and an authorized media destination; the matching store thumbnail or official pack screenshot per region.
Read [planning.md](references/planning.md) while planning, [sequence.md](references/sequence.md) while writing JSON,
and [showcase-lessons.md](references/showcase-lessons.md) for the known-good timing and composition. The
LimeZu Modern project in [examples/limezu-modern](references/examples/limezu-modern/) is the runnable v1 example.

When a sprite showcase uses 3D model sources, follow the [model-to-sprite workflow](references/authored-scenes.md#3d-models-in-a-sprite-showcase)
before authoring the world.

## Author the world

1. **Inventory** every card by pack, kind, theme, actions, directions and renderable source, starting from installed
   cards and their declared clips; never invent a source path. List every pack that must appear.
2. **Recreate the store thumbnail first**, as a still: its ground, walls, props, density, layering and camera. Put
   the reference beside the render and fix the largest mismatch before adding motion. Normalize an accepted earlier
   region instead of replacing it with a sparser cast; deviate only for a named correction or a missing asset.
3. **Plan** compact adjacent regions with purposeful density, protected focal zones and one story beat each, all stop
   centres on one closed route including the final-to-first seam. Lay out and dress each region with
   `gm-level-design` (natural clusters, dressed edges, landmarks in light). A beat names a stable actor id, a real card
   action, its target, the target's one-shot reaction and `[start, contact, end]` timing. An attack without a target
   and reaction is not a story. Face actors toward targets, hold a death or settled pose; ambient motion may loop,
   combat must not.
4. **Make it continuous.** 45-degree diamond seams for isometric sets, grid seams for top-down; neighbouring regions
   overlap their scenery and every region is larger than its square camera. Ground covers every edge with coherent
   paths and transitions; never empty canvas or clashing ground edge to edge. Use an opaque terrain-matched underlay
   where a tile has transparent margins, and render paving and paths flush, without a raised side face.
5. **Hero and pace.** A real `walk` clip at its natural cadence, one projected-pixel ground speed for the whole route,
   the square camera following the hero; stop times come from route distance (change distance, never walk speed),
   every interval within 2%. Route the hero through visible rooms in an open cut-away, using the runner-foreground
   layer when a shell would hide it. No idle bob or run in place of a walk.
6. **Sheets.** Exactly 24 additional non-scene assets per stop; animated sprites rotate through the set's full
   direction order on one tempo. A design appears in the world or its paired sheet, never both; use every required
   pack once, in deterministic order.
7. **Write** `sequence.json`, `regions/*.json` and `sheets/*.json` ([sequence.md](references/sequence.md)). Every placed
   sprite has a unique stable id and a collision class; reserve its whole footprint, never place by anchor point alone.
   Keep `tile_sprites`, `sheet_sprites`, beats, stop start times and `required_packs` explicit. Names are manifest
   metadata only; renderer inputs carry no labels or captions.

## Check, render, publish

```sh
node scripts/assets/showcase/check.mjs --project <dir> --assets-root <library> --catalog <cards.index.json>
node scripts/assets/showcase/render.mjs --project <dir> --assets-root <library> --catalog <cards.index.json> --output <scratch-output>
```

The checker validates card ids, actions, facings, stable actor ids, story targets, contact timing, pack coverage,
ordering and region/sheet non-duplication, and samples route ends and both sides of every diamond seam. Its route
preflight must report zero corridor intersections; every frame zero footprint overlaps, zero disallowed actor/solid
intersections, zero runner occlusions, and the hero's foot point on a `role: "path"` ground layer. Fix the layout,
footprint, painter order or path when a count is non-zero; never waive a failed frame after rendering.

The renderer emits one per-region track and one synchronized per-sheet track, each as an H.264 MP4 (`yuv420p`,
`faststart`, `moov` before `mdat`), an infinitely looping GIF fallback and a poster from a representative story frame,
plus per-stop posters, a speed table, manifest start times and one-frame-per-second timeline frames. It probes
everything before writing `manifest.json`.

The consuming client uses pre-rendered media only: it loads each shared track once with `autoplay loop muted
playsinline`, falls back to the GIF or poster, and seeks both tracks to a stop's manifest `start_time`. It never swaps
per-stop videos, runs the compositor, a game engine, or canvas rendering. Publish per
[publication.md](references/publication.md).

## Look, then judge the set

- With `gm-verify`, inspect the one-frame-per-second timeline and start, contact, reaction, result and seam stills of
  every stop at desktop and phone sizes, including the final-to-first seam. Look for cuts, empty edges, clipped feet,
  footprint-order mistakes, hidden focal actors, floating wall props, misaligned composites, repeated placements,
  unreadable action/reaction pairs, upward rain or snow, synchronized particles and an unnatural cadence. Close-up
  every building: walls meet, one roof covers the shell, doors sit in walls. Fix the worst defect and re-render.
- Judge the set once per round, not file by file: score `cohesion`, `reference_fidelity`, `brief`, `mesh_quality`,
  `texture_quality`, `assembly`, `scale`, `labels`; pass only with none below 6 and an average of 7 or more. Write the
  round as JSON and run `python3 -I scripts/assets/set_critic.py round.json` (with `--work <output-dir>` it refuses a
  pass while the manifest, lineup still or thumbs are missing); it caps fixes at five and stops at eight rounds, or
  three without beating the best. A diorama hides scale, so check proportion against a scale bar with
  `python3 -I scripts/assets/check_glb.py --lineup`. Deliver the best version at the cap. Detail:
  `docs/research/anykit-lessons-2026-11.md`.

## Sprite showcase completion gate

Checker and media probe pass; the route closes physically with every interval within 2%; zero corridor intersections,
footprint overlaps, solid intersections, runner occlusions and off-path frames; rain and snow fall down-screen; every
installed pack appears; each sheet interval shows 24 distinct sprites; paired casts do not overlap; every stop and
both tracks were inspected; the published surface seeks both tracks by manifest time; the last critic round passes.
Record a physical iPhone Safari playback check as post-deploy when the workspace cannot run it; never claim it ran.

## Other skills and tools

This skill's tools, preferred first: [external-resources.md § Video and trailers](../gm-core/references/external-resources.md#video-and-trailers).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm options check`.
