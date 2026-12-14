# Budgets: triangles, textures, texel density, LODs, draw calls

OGM games run in a phone browser first. The camera sets the budget: a model seen at 120 px tall on a phone gains nothing
from 100k triangles or a 2K texture. Each number below links to the gate that checks it.

## What the tools enforce

| Gate | Limit | Where |
|---|---|---|
| `check_glb.py --budget low` / `medium` / `high` | 20k / 100k / 200k triangles per item | `scripts/assets/check_glb.py` |
| `check_glb.py --texture-cap` | 2048 px (default) | same |
| `check_glb.py --require-lod1` | `<name>_lod1.glb` at 15–40% of the LOD0 triangles | same |
| `check_glb.py --height` | measured height within 5% of the looked-up height; origin within 2 mm of bottom-centre | same |
| `check_glb.py --texel-min` | px/m per textured primitive (`--texel` reports it) | same |
| `check_glb.py --rig` | at most 4 influences, weights sum to 1, no unweighted vertex, one root, clip metadata | same |
| `gm assets validate` | no Khronos glTF validator errors (`--strict`: no warnings) | `packages/gm-cli/src/commands/assets/validate.ts` |
| `gm build assets` tier `desktop` | full mesh, textures resized to 2048, WebP q85, meshopt | `packages/gm-cli/src/commands/build/assets/model.ts` |
| tier `mobile` (the default `--budget`) | simplified to 50% (error 0.001), textures 1024 | same |
| tier `low` | 25% (error 0.01), textures 512 | same |
| `--lod`: runtime LOD1 per tier | a quarter of the tier's triangles, for unrigged, unkitted models of 1,000+ triangles; `assets.lod(id, distances)` | same |
| budget per tier and load phase | 2 MiB, 48 files, 300k triangles, 100 MB GPU texture memory, 1024 px largest texture | `.../build/assets/budget.ts` |

The 300k triangles and 2 MiB cover everything that loads at boot on the mobile tier. Load the rest lazily
(`gm assets register --phase lazy:<group>`). A `medium` 100k item uses a third of the boot budget on its own. Start low.

## Triangles by role (phone-first web game)

| Role | Mobile target | Desktop ceiling | Notes |
|---|---|---|---|
| Player or hero character | 5–15k | 30k | the camera gets closest to it; spend here first |
| Enemy or NPC (a few on screen) | 2–7k | 15k | |
| Crowd or swarm unit (10+ on screen) | 300–1,500 | 3k | instance it; Android's Armories demo ran 360-triangle crowd units at 60 fps on mid-range phones |
| Interactive prop or weapon | 0.5–3k | 8k | a weapon on a hand joint counts toward its character |
| Background prop | 100–2,000 | 5k | merge static props into one mesh, or instance repeats |
| Building or kit piece | 1–10k | 30k | kit pieces share one atlas material |
| Whole visible scene | under 200k | 500k | |

These ranges come from Android's geometry guidance, Unity's mobile art guide and common mobile practice (sources at
the end). Under 1,000 triangles, a LOD saves almost nothing.

## Texel density

Pick one environment density per game and lock it. Hero assets may go above it. Nothing seen at the same camera
distance may go below it. Formula: px/m = texture px × (UV island share of 0–1 space) ÷ surface metres.

| Camera | Environment | Characters | Hero props, faces |
|---|---|---|---|
| Top-down or isometric, phone | 128–256 px/m | 256–512 px/m | 512 px/m |
| Third person | 512 px/m | 512–1024 px/m | 1024 px/m |
| First person | 1024 px/m | — | 1024–2048 px/m |

Stylised low-poly packs often use one small palette atlas with flat colour swatches and
no real texel density. Keep that convention when you extend them: sample the pack's atlas and never add a
photographic texture to a palette-atlas set. Measure it with `check_glb.py --texel`, and fail a game's floor with `--texel-min`. Check it by eye in Blender with a UV checker render. Squares of equal size
across neighbouring objects mean the density matches.

## LOD chain

- Each level cuts about 50% of the triangles: LOD0 100%, LOD1 50%, LOD2 25%, LOD3 12% or an impostor. `check_glb.py`
  wants LOD1 at 15–40% (about a quarter), so for a two-level item, cut LOD1 to about 25%.
- Switch on projected screen height, not on distance. One common rule switches when an average triangle covers about 10
  px. In three.js, `THREE.LOD.addLevel(mesh, distance)` takes distances, so convert from the camera's FOV and the
  object's height.
- Keep the silhouette: head, shoulders, weapon, wheels and door frames must survive every LOD. Interior and flat
  detail goes first. Render LOD0 and LOD1 side by side at the switch distance; if you can tell where the switch happens,
  cut less.
- Skinned meshes: simplify with the skin weights locked (Blender Decimate keeps them; meshopt `lockBorder` keeps seams).
  Then re-check the extreme poses, because decimation collapses elbows and knees first.

## Draw calls, materials, bones

- Draw calls: aim for under 100 on a phone and under 200–250 at worst. One material on one mesh is one draw call.
  Merge static geometry, share one atlas material across a kit, and use `InstancedMesh` for repeats
  (`vendor/threejs/threejs-performance`).
- Materials per character: 1–2. Every extra material slot is another draw call per instance.
- Bones: at most 4 influences per vertex. Fewer than 75 deform bones for a hero (the Mixamo auto-rigger's standard
  skeleton has 65; its no-fingers option has 25), and 20–30 for a crowd unit. A skinned mesh cannot use plain `InstancedMesh`. For crowds, bake the clips to
  a vertex-animation texture, or use flipbook sprites (gm-sprite-forge).
- Vertex count per mesh stays under 65,535 when 16-bit indices are wanted. A hard edge or a UV seam splits a vertex,
  so count vertices as well as triangles.

Runtime frame time, shader warm-up, pooling and automatic quality tiers belong to the performance skill
(`gm-performance`). This file covers only what an asset brings into them.

## Sources

- Android Developers, [Geometry](https://developer.android.com/games/optimize/geometry): a 50% cut per LOD, 65,535
  vertices per mesh, 360-triangle Armories crowd units.
- Unity, [Mobile art optimisation, part 1](https://unity.com/how-to/mobile-game-optimization-tips-part-1).
- Texel density: [Clinton Crumpler, texel density PDF](https://static1.squarespace.com/static/5d5eb34eac3f110001ae71de/t/61fbc17457c3c3465fe8edf4/1643889045474/clinton_crumpler-abf6b83b3b65-Texel_Density.pdf),
  [StraySpark resolution guide](https://www.strayspark.studio/blog/texture-resolution-guide-games-512-1k-2k-4k).
- Mobile triangle ranges: [Polyforge](https://polyforge.xyz/optimize/for-games), [Wandy3D](https://wandy3d.com/blog/optimize-3d-models-for-mobile-games).
