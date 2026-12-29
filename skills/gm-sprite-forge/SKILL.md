---
name: gm-sprite-forge
description: Load for lane:clone work and any sprite that must match a pack's pixel style exactly - rebuilding or varying a pack sprite, turning a 3D model into an isometric pixel sheet (gm sprite from-model, Blender rigs, finish C4), base bodies and gear layers, rigging and attack motion for sprites, and scoring a rebuild against its original with gates.json. Not for creative-lane mocks (gm-image-mock) or general 2D animation craft (gm-sprite-animation).
---

# Sprite forge

This is the `lane:clone` skill: a rebuild or variation clones the pack's existing style exactly (creator,
2026-11-20). No creative reinterpretation; creative screens and scenes belong to `lane:creative` (gm-image-mock). A
clone that is "better" than the original is off-style. Timing, poses and pixel-craft rules that apply to every 2D
sprite live in `gm-sprite-animation`; this skill adds the clone pipeline and its gates.

## Hard rules

- **Packs first.** Look for an existing sprite to use, recolour or kitbash (`gm-assets`, `gm-asset-variants`) before
  rendering anything. Clone; never write into a pack directory or over an original.
- **In this lane a generated 2D image is never the production sprite.** It is a review option or a reference. Outside
  the clone lane, `gm-image-mock` says how a selected image enters a game.
- **Pack files leave the machine only as mock references** through gm-image-mock's `request-mock.py`, and only for a
  pack whose rights include `style-reference` (the broker checks). Nothing else (fal, video, upscalers) receives a pack
  file or a render that embeds pack pixels. The generation rules in full are in `gm-image-mock` (Generation).
- **Mark AI-assisted output** `ai_generated: true` in its manifest or `recipe.json`.
- **Static before motion** (creator, 2026-11-21): no walk or other animation is rendered, scored or posted for a
  character until the creator has approved its static eight-direction sprite. Review stills one frame per direction;
  a "Matches" on the stills Command opens the animation round. The character gates' `motion_corr` and `frames_match`
  cannot pass on stills: judge the still metrics and leave those two to the first walk round.
- **Restricted outputs stay local.** Renders that embed pack pixels live under `assets-local/`, never in a repository.

## Pick the route

| Need | Route | Command |
|---|---|---|
| a sprite the pack nearly has | variant of a clone | `gm-asset-variants` (palette swap, parts) |
| a catalog 3D model as a game sheet | **default** | `gm sprite from-model <model-card-id> --dirs 8 --anim idle,walk` |
| how a model or whole pack looks in engine | preview | `gm py -- skills/gm-sprite-forge/scripts/pixel_preview.py <model\|dir> --out <dir>` |
| a custom prop, tile or tree blockout | CPU Blender rig | `scripts/render_sheet.py`, `scripts/blender_iso_rig.py`, `scripts/render_vegetation.py` |
| a new character mesh | GPU bake-off routing | [gpu-bakeoff.md](references/gpu-bakeoff.md) (fal TRELLIS is an Executor host step) |
| rig and motion on an approved mesh | rig-motion cells | [rig-motion.md](references/rig-motion.md) |
| a pack sprite at free rotation | sprite stacking | [pipeline-commands.md](references/pipeline-commands.md#sprite-stacking) |
| an approved asset others can reuse | generated library | `gm sprite-forge promote <round-dir>` ([generated-library.md](references/generated-library.md)) |

Every option of every command is in [pipeline-commands.md](references/pipeline-commands.md). Run Python scripts with
`gm py --`; Blender 4.3 and `flock` must be on PATH (`gm py setup` builds the image environment on the host).
`gm sprite from-model` needs an isometric `pov` in `gm.lock.json` and an `assets.lock.json`; after it renders, run the
`gm assets register` line it prints to put the sheet in game builds.

## The target pack's measured style

A clone matches the pack it copies, so measure that pack before rendering anything, never assume one camera or scale
for every game. Read the pack's doc (gm-core, Context docs: Open-Games `docs/packs/<pack>.md`); if it has no measured
style yet, measure one original with `scripts/study.py`, `measure_sheet.py` and `spritemetrics.py` and write the result
there. A worker trips on:

- **Camera:** projection, angle from vertical, yaw and the ground tile's size, checked with `blender_iso_rig.py` and
  `carve_hull.py`.
- **Sheets:** cell size, direction rows and their order, frames per direction.
- **Scale:** the body's box and foot row in its cell. Never mix pixel scales in one view (no mixels). A 3D model
  renders at one pixel scale per pack: the game's `gm.lock.json` `pixel.hero_px` over the pack's measured
  `collection_info.ref_height`, never fitted per model unless asked (`--fit-model`), and a pack without `ref_height`
  is refused ([pixel-scale contract](references/pipeline-commands.md#pixel-scale-contract)). Size a sprite in the
  render, not with a fractional `setScale` in the game (`gm check` warns on one in a pixel-art game).
- **Finish:** alpha (binary or soft), shade plateaus, outline or darkened rim, hard-step share
  (`spritemetrics.crispness(sm.load(png))`). Finish **C4** is the default (`presets/finish-c.json`), tuned to the
  creator's crisp-finish preference (`preferences/pixel-finish.json`, #1338: "sharper edges and sharper shade/color
  transitions. clear lines separating clothing from skin"); finish B is kept only to compare. A rebuild whose model colours are
  wrong for the pack takes the pack's colours with `scripts/pack_colours.py` (bands stay hard).
- **Shadows:** contact-shadow alpha, and whether the pack ships shadowless sheets with a separate shadow sheet.

## Characters with swappable gear: base bodies and gear layers

When a game's characters change gear, build each as a base body (the pack sprite's face, hair, build, proportions,
palette and pixel scale, all gear removed, plain undergarments, neutral A-pose) and judge the modelling step on body,
face, palette and scale only. A stance or pose that differs from the pack's Idle is fixed in rigging, never by
re-generating the mesh. Add `--cloth-split` to finish C so pale undergarments do not merge into skin. Which bodies a
game needs is the game's decision (its `docs/<slug>/CONTEXT.md`).

Armour, weapons, helmets and robes are separate meshes on hand or body bones, rendered through the same camera, scale,
frame count and direction order as the body, so the game layers them in a fixed draw order. A 3D pack can fit one asset
kind and not another through the pixel finish: pick per kind from a lineup and record it in the pack doc. Weapon angle
and blade spin are a separate fix from the motion ([rig-motion.md](references/rig-motion.md#what-the-rounds-taught-any-game)).

## Motion: pick the clip, not the tuning

The creator rejected every round that added our own layers (stance, IK, foot lock, hand keys, retime) and approved
professional animator or mocap clips retargeted by name and sampled evenly as delivered (2026-11-24). When a move reads wrong, find another clip. Hit-stop, flashes and
holds are runtime effects (`gm-sprite-animation`), never edits to the sheet. A body that arrives rigged skips the fit:
set `rigged` on the cell and check each frame against the pack clip with `scripts/motion/pose_overlay.py`.

## Verify

1. **Look first.** Contact sheet at 1x and 4x nearest beside the original, on the game's ground in its daylight:
   `scripts/pixel_lineup.py <out> --ground base.png,overlay.png --refs <pack original> --holder <hero>`.
2. **Score:**
   ```sh
   gm py -- skills/gm-sprite-forge/scripts/score.py original.png rebuild.png --gates prop
   gm py -- skills/gm-sprite-forge/scripts/score.py original.png rebuild.png --cell 64 --gates character-64 --json scores.json
   ```
   Gates live in `gates.json` (prop, character-64, character-128). Scores are diagnostic: the Knight round the
   creator approved failed five gates. A visual verdict beats a score; a score never replaces looking.
3. **In the real game:** capture the sprite in play (`gm-verify`; `gm run`, `gm shot --sheet`) and, for any
   clip, send an MP4 (the review page rejects GIF).
4. **Review:** one open Command per ticket, comparison media and checkpoints per
   [review-lane.md](references/review-lane.md). Record each relayed verdict in `calibration.jsonl`; propose gate
   changes with `scripts/calibrate.py`, never by editing `gates.json` by hand.

## References

- [pipeline-commands.md](references/pipeline-commands.md): every command's options (from-model, render rigs,
  vegetation, cloth, scoring, pixel preview and finish C, lineup, stacking).
- [review-lane.md](references/review-lane.md): round contents, comparison sheets, checkpoints, calibration.
- [rig-motion.md](references/rig-motion.md): rigging, motion cells, attacks, what the rounds taught (combat-feel reads it too).
- [gpu-bakeoff.md](references/gpu-bakeoff.md): mesh-source routing, GPU arms, fal ledger.
- [generated-library.md](references/generated-library.md): promote and rerun approved assets.

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § Sprites and animation](../gm-core/references/external-resources.md#sprites-and-animation).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm assets register`, `gm py`, `gm py setup`, `gm run`, `gm shot`, `gm sprite`, `gm sprite-forge`; its `scripts/` folder.
