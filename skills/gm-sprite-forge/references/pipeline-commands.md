# Pipeline commands

The full options of every gm-sprite-forge route. SKILL.md says which route to take; this file says how to drive it.
Run the Python scripts with `gm py --` (workers) or the forge venv `~/.local/share/ogm/forge-venv/bin/python` (host).

## Measure a pack sheet

Compare results against the target pack's measured style (its pack doc, Open-Games `docs/packs/<pack>.md`). The local measurement harness needs Python with Pillow, NumPy and SciPy installed:

```sh
python skills/gm-sprite-forge/scripts/measure_sheet.py path/to/sheet.png --cell 64
python skills/gm-sprite-forge/scripts/measure_sheet.py path/to/prop.png
```

The script reads the input and prints JSON; it does not modify the image. Use the matching cell size for the sheet. The numbers describe the reference packs, not an automatic pass/fail score.

## Pixel-scale contract

Every 3D-to-sprite path (`gm sprite from-model`, `pixel_preview.py`, `motion/render_motion.py`, `gpu_bake_rig.py`) uses
one scale, from `scripts/pixel_scale.py` (#2337):

`scale = hero_px / (ref_height * unit_px * sin 60 deg)`, with `unit_px` = 128 / (2 sqrt 2) px per world unit (one
128x64 tile edge) at a 128 px cell.

- `hero_px` belongs to the game: `gm.lock.json` `"pixel": {"hero_px": 43, "tile": [128, 64]}`. With no `pixel` block,
  43 (the pipeline reference; SmallScaleInt HD humans stand 55-70 px in 128 px cells).
- `ref_height` belongs to the pack: the collection card's `collection_info.ref_height`, the world height of the pack's
  standard character (or a declared reference for packs without characters), measured at intake
  (`gm-asset-intake` step 7b+). Measured so far: KayKit 2.40, Kenney 0.78, Quaternius 2.71.
- A render without the pack's `ref_height` stops with an error naming it; there is no 1.8 or per-model fallback. Fitting
  each model to its own height is an explicit option (`--fit-model`, `--fit`, `fit=1`), recorded with the render.
- Every sprite of a pack then shares one scale: a large character stays larger than the plain one, and a prop keeps
  its size beside the hero. Sheet metadata and `recipe.json` record `hero_px`, `ref_height`, its source and `scale`.

## `gm sprite from-model` (catalog model to game sheet)

For a model in the asset catalog, use `gm sprite from-model` as the default route to a game sheet. Run it inside the game repository (or select a game with `--game <slug> --games-dir <directory>`):

```sh
gm sprite from-model <model-card-id> --dirs 8 --anim idle,walk --animation-source <animation-card-id> --python <python-with-image-dependencies>
```

The command accepts glTF and GLB cards whose external files are declared on the card. It requires an isometric `pov` in `gm.lock.json`, and an `assets.lock.json`. It renders locally with the reviewed finish C default and the pack isometric camera. After rendering, use the printed `gm assets register` command to include a sheet in game builds; it records source cards and rights, moves the sheet to the blob store, and removes the local copy. Rerun the renderer to recreate that copy before another registration. Static models produce `static.png`; rigged models produce one sheet per requested animation. Each sheet has directions in rows and sampled frames in columns, a metadata JSON file, and a `.png.provenance.json` containing the effective source rights. Animation names must match the start of an action name, and an absent clip is an error. Supply an animation-source card when the model does not contain its clips; repeat the flag for clips in separate cards. Repeat the command after editing a model or preset: unchanged inputs retain the existing sheet, while changed inputs rebuild at the same path. The scale follows the pixel-scale contract above: the model's collection card must carry `collection_info.ref_height`, and `hero_px` comes from `gm.lock.json` `pixel.hero_px` (else 43). `--height-px <number>` overrides `hero_px` for a comparison; `--fit-model` fits the model to its own height instead (recorded). `--preset <path>` selects a finish C JSON preset; SSI-palette presets needing extra reference images are not supported by this command. One sheet may contain at most 8 million supersampled pixels and a frame may be at most 512 pixels; use fewer frames or directions if it exceeds that bound. Run `gm py setup` on the host for the default image environment, or pass `--python` for an environment with Pillow, NumPy, SciPy and scikit-image. Make Blender 4.3 and `flock` available on PATH. The retained local sheet is a rebuild cache; do not commit restricted pack sprites. Never send restricted pack sprites to image generation.

## Calibrated CPU render (`render_sheet.py`, `blender_iso_rig.py`)

For calibrated CPU rendering, install Pillow, NumPy, SciPy and scikit-image in a local Python environment and make Blender 4.3 available on PATH. Render a 15-frame, eight-direction sheet from a Blender file with:

```sh
python skills/gm-sprite-forge/scripts/render_sheet.py blend output/walk.png --mesh model.blend --start 1 --end 30 --cell 64 --derived-from "source model" --shadow-sheet output/walk-shadow.png
```

The Blender import keeps mesh materials and animation, but ignores source cameras and lights; prepare the mesh with the desired materials before rendering. The script samples the inclusive animation range evenly, renders at lowered CPU priority, and writes a JSON manifest beside the sheet. Add `--ai-generated` when the source or output is AI-assisted. `cube`, `rock`, and `hull` are also available; `hull` takes an OBJ via `--mesh`. The separate shadow sheet contains black partial-alpha shadow pixels; without it, those pixels remain in the main sheet. For four 256-pixel prop views or the tile calibration, run `blender -b --python skills/gm-sprite-forge/scripts/blender_iso_rig.py -- tile output/ samples=1`. The hull carver and finisher expose their arguments with `--help`. Never write into a pack directory.

## Vegetation rigs and export

The experimental `tree` rig scene accepts `dense=1` for a seeded clustered canopy and `leaf_count` (1–100000, default 24000) to control its detail. `canopy_scale`, `crown_width`, `crown_depth` and `crown_height` adjust the crown proportions. This is a blockout and has not passed the vegetation reference gates. Set `shadows=0` on the rig when the reference has no cast-shadow pixels. Render and score against the relevant original before using it.

After a variant is approved, render and package all four views in one command:

```sh
python skills/gm-sprite-forge/scripts/render_vegetation.py tree assets-local/sets/smallscaleint-vegetation/ tree-v1 --source-card source.card.json --source-collection collection.card.json --metadata provenance.json --seed 42 --dense --shadowless
```

`provenance.json` must provide `agent.backend`, `agent.model`, a nonempty `skills` list and `tool_versions.blender`. The recipe records those fields, the source ID, generator hashes, seed and parameters. Use `--yaw` to preserve the orientation selected in a matrix and `--sun-elev` to set the light elevation in degrees (default 65). Use `--fanout`, `--spread-min`, `--spread-max`, `--leaf-count`, `--crown-width`, `--crown-depth` and `--crown-height` to tune branch and crown shape. For `tree`, `--dense --fine-canopy` uses smaller, overlapping leaf geometry and a wider range of foliage shades. For `tree` and `bare`, `--attachment-min T` sets the earliest 3D branch attachment along each parent (default 0.55). For `bare`, `--organic-bare` selects a rooted, segmented branch layout; it cannot be combined with non-default `--lean`, `--levels`, `--fanout`, spread or attachment controls. `--branch-width W` scales the 3D branching spread horizontally (default 1); `--branch-radius R` sets trunk and branch thickness (default 0.07). For `bush`, `--bush-vertical-scale S` scales the 3D shrub vertically about its ground origin (default 1); `--bush-leaf-detail` adds seeded 3D surface leaf cards with palette-derived tones; `--bush-mass-count` and `--bush-mass-radius` set the number and size of 3D shrub masses. For `conifer`, `--branched --tiers N --spokes N` enables an experimental seeded bough model. For `plant`, `--leafy --count N --extent X --plant-height H --leaves-per-cluster N --leaf-width W` makes seeded leaf clumps with a width multiplier (default 1); `--leaf-length-scale` adjusts their 3D radial length (default 1). Add `--leaf-shading` for independently seeded leaf-tone variation. Use `--batch-size` and `--batch-radius` to scatter small groups instead of individual clumps. This remains a blockout. `--palette palette.json` supplies per-style `foliage` and `bark` objects, each with `hi`, `mid` and `lo` RGB integer arrays; the recipe records the supplied palette. Its geometry remains experimental; the command does not confer approval.

Once a vegetation variant has passed the applicable review gate, package four rig renders named `N.png`, `E.png`, `S.png` and `W.png` outside the pack:

```sh
python skills/gm-sprite-forge/scripts/vegetation_export.py renders/ assets-local/sets/smallscaleint-vegetation/ tree-v1 --source-card source.card.json --source-collection collection.card.json --recipe recipe.json
```

The exporter finishes the PNGs, copies the source collection rights into the generated collection and asset cards, records the source card and recipe, and refuses pack paths or existing variant names. It does not approve the output or run a style gate.

## Cloth drape

For a draped canopy, build a subdivided mesh above the frame in a local Blender Python script, then use the cloth helper:

```python
import sys
sys.path.insert(0, "skills/gm-sprite-forge/scripts")
from cloth import drape

drape(canopy, pin_indices=[0, 12, 156, 168], colliders=[front_rail, rear_rail], frames=45)
```

Choose pin indices for the actual mesh and place them at the support points; they are zero-based vertex indices, not coordinates. The helper simulates frames 1 through `frames`, applies the cloth modifier to freeze the settled shape, and removes its temporary pin group and collision modifiers. It restores the scene frame and selection; it does not open or save a file. The cloth and collision meshes must be in the current scene, and colliders must not already have collision modifiers. Subdivide the cloth enough to make folds, and model an irregular hem in the mesh before simulating it. Inspect the baked mesh and all reference-matched views for gaps, intersections and unnatural stretching; the simulation alone does not guarantee a match. Save the result only to a new local experiment file, never over a pack original.

## Scoring a rebuild

Score a rebuild against its original with the same dependencies:

```sh
python skills/gm-sprite-forge/scripts/score.py original.png rebuild.png --gates prop
python skills/gm-sprite-forge/scripts/score.py original.png rebuild.png --cell 64 --gates character-64 --json scores.json
```

The sheet report includes each occupied frame, row counts and motion correlations; gates apply to the mean metrics and require matching frame positions. A missing palette or undefined motion correlation fails its gate. The shift is the displacement applied to the rebuild to align it with the original. `--json` writes the numeric report and gate results; the console also prints PASS or FAIL per gate.

## Pixel preview, finish C and the in-engine lineup

To see how any 3D model or whole pack looks in engine, run `scripts/pixel_preview.py <model|dir> --out <dir> --pack-card <collection.card.json> [--hero-px 43] [--dirs S,SE,SW] [--anim rig.glb]` (forge Python, Blender on PATH): one Blender run renders each model through the pack camera at the pack scale of the pixel-scale contract (`--ref-height H` declares the pack's height instead of the card; `--fit` fits the run to its own median height; one of the three is required; idle when an idle action exists), applies finish C4, and writes raw and pixel PNGs plus one raw | pixel contact sheet per group (characters, armor, weapons or weapon kinds, props, environment). `--finish C --variant C1|C2|C3` selects an earlier variant (#1338, `scripts/pixel_finish_c.py`, `presets/finish-c.json`): Kevin found B fuzzy beside the pack ("sharper edges and sharper shade/color transitions. clear lines separating clothing from skin"). It renders at 4x without anti-aliasing plus albedo and depth passes, downsamples by majority vote, finds materials from the albedo, and gives each 2-4 hard bands, 1 px lines where materials or depths meet and a darkened local outline. C1 takes the pack's tones in 3 soft bands, C2 the pack's tones in 4 bands with darker lines and outline, C3 keeps the model's own colours in 4 crisp bands. C1 and C2 need `--ssi` with pack sprites of the same kind (the HD character Idle frames for heroes and weapons, the fantasy tileset for props and buildings); the command refuses to run without them. Add `--cloth-split` for base bodies in pale undergarments, or their white undergarments merge into pale skin. A hero motion cell takes finish C with `"pixel": {"finish": "C", "variant": "C1"}` ([rig and motion](references/rig-motion.md#cellsjson)); its cloth and weapon masks are its materials. To score crispness against the pack, call `spritemetrics.crispness(sm.load(png))` (pack Idle frames: 13-52% of differing neighbours are hard steps, B 1%). C4 is the default: it preserves model albedo hue, uses no internal separation lines and a light one-pixel rim, and retains small details. Use `--finish B` to compare the older finish. Compare the same kind of object from both packs at the same scale. For either finish, `scripts/pixel_lineup.py <out> --ground base.png,overlay.png --refs <pack original> <base bodies> --holder <hero>` composites each group in engine: the game's ground tiles in its daylight, every item at 1x beside the hero and the pack original, weapons at real-world size in the hand (1x and 3x). Strips wrap after six items, and the zoomed card adds labelled close-ups. Props and environment use SW by default; `--iso-dir` overrides that direction.

**Pack colours.** When a rebuilt model's own colours are wrong for the pack (the TRELLIS goblin came out tan and red, the pack's goblin is green and brown), run `gm py -- skills/gm-sprite-forge/scripts/pack_colours.py <pixel-dir> <out-dir> --refs <pack original frames...> --materials 5` (3 for a tree) on the finish C stills of one model. It groups the colours of the rebuild and of the originals into materials, pairs them by pixel share, shifts each rebuild material onto its partner's hue in one step and matches lightness to the originals, so the hard shade bands and the alpha stay as finish C made them. Show it next to the model's own colours: Kevin approved the goblin and Tree E3 in pack colours and kept Orc 01 in its own, already close (#1195, 2026-12-10).

## Sprite stacking

Sprite stacking ([vendored skill](../../vendor/sprite-stacking/skills/sprite-stacking/SKILL.md), local, free) fits when an object has four orthographic pixel views (top, side, front, back) and must turn smoothly: it carves a visual hull into a slice strip and renders any angle. It is arm S of the bake-off, scored with `score.py` like every other arm. An isometric pack's N/E/S/W prop views have no top view, so a stack built from them is an approximation: a visual hull fills the gaps between thin branches and twigs, and a stack is one rigid pose with no walk cycle. Run its slicer with the forge Python, never install it with `npx skills add`.
