# Reference QA

Open after a model, rig, animation or look round, before it goes to review: compare it (in Blender and in the game) with
its reference, and report ranked defects with evidence and a verdict: ship, ship with notes or no-ship.

Adapted from `arjun988/blender-skills` QA Review, commit `904f095d8f36a6e72adaebb08d07f884a074743d` (MIT, [licence](reference-qa.LICENSE.txt)). Numeric
tolerances adapted from `majidmanzarpour/blender-game-skills` (blender-image-to-3d gates).

gm-verify decides whether a scene or game change is fit to show the creator, and its
[concept fidelity loop](../../gm-verify/dream-loop.md) brings a whole render to concept art. Check the asset here first,
then run gm-verify on the scene that uses it.

## 1. Name the reference

Use the most specific reference that exists, in this order: an approved round or design (preference
`approved-design-parity`), then the pack original the asset must match, then the creator's concept art, then the
ticket's mock. Record its path and what it shows (view, pose, scale cue). Compare only what the reference shows: an
inferred back side is "inferred", not a defect against the reference.

## 2. Capture matched evidence

Capture the same subject, pose, framing and game state as the reference.

| View | When | How |
|---|---|---|
| Reference-matched view | always | the same camera angle and focal length or ortho scale as the reference, at gameplay size and at 2x |
| Three-quarter view | always | Blender clay and material renders (SKILL.md section 6) |
| Orthographic front and side | proportions matter | ortho camera, with a scale bar from `check_glb.py --lineup` |
| Wireframe | topology, LOD or budget in question | Blender wire overlay; show LOD0 and LOD1 side by side |
| Extreme poses, clip strip | rigged or animated | [rigging-animation.md](rigging-animation.md); a strip of each clip at the game camera |
| In game | always, for a runtime asset | `gm run --frames 0,2,5 --out shots/` and `gm shot --sheet shots/` |

Blender renders alone never pass a runtime asset: lighting, colour space and LOD differ in the engine. Record the
camera, the scale, and the triangle and texture numbers (`check_glb.py` JSON) beside the stills. Never depend on
Blender MCP being installed.

## 3. Measure what can be measured

- **Budgets and scale:** `python3 -I scripts/assets/check_glb.py --budget <tier> --height <m> --require-lod1 <glb>`. A
  failure is a blocker.
- **Silhouette and structure against a 2D reference:** `gm look score <reference.png> <capture.png> --out
  compare.png`. Use `--region name=x,y,w,h` for the parts that matter (the head, the weapon). It reports SSIM and
  edge IoU. Crop both images to the same subject and scale first: a mismatched crop measures the crop, not the asset.
- **Silhouette gates** (mask IoU at the reference view): 0.85 or more for a blockout, 0.90 or more for a finished form.
  Key proportions (head-to-height, shoulder width, limb lengths) within 5% at blockout and 2% when finished.
- **Sprite outputs of a 3D model** (the 3D→pixel pipeline): `gm py -- skills/gm-sprite-forge/scripts/score.py
  <original.png> <rebuild.png> [--cell N] --gates prop|character-64|character-128`, read as gm-sprite-forge describes.
- **Round trip:** reimported clip names and lengths, bone count and height within 1% (SKILL.md section 5).

A number never replaces looking. A screenshot review ends in a verdict, not a fidelity score.

## 4. Rank the defects

List each visible defect with its severity, its evidence (file and region) and one concrete next action. Put the worst
first.

| Severity | Examples |
|---|---|
| Blocker | broken or flipped normals, holes, wrong scale (beyond 5%), floating or sunk origin, failed budget, unweighted vertices or a mesh exploding in a pose, missing clip, a loop that pops, licence or rights problem |
| Major | silhouette or proportion off the reference, unreadable at gameplay size, wrong palette or material (for pixel output, the fuzzy finish preference `pixel-finish` rejects), foot slide, gear clipping through the body, forward axis different from the rest of the set |
| Minor | texel density mismatch with neighbours, small seams, an LOD switch you can see, a contact frame off by 1–2 frames |

Write the defect precisely: "the left pauldron clips the neck at frame 12 of Attack_Chop", not "the armour looks off".

## 5. Verdict and re-check

- **Ship:** no blocker and no major.
- **Ship with notes:** no blocker. Each major has a written reason it can wait, and the note goes to the decision
  inventory or the review round.
- **No-ship:** any blocker.

Fix the worst problem first, re-capture the same views and re-measure. Never claim a visual pass without opening the
new evidence. Keep licensed assets local, and follow the mock broker's reference policy for anything that goes to
image generation.
