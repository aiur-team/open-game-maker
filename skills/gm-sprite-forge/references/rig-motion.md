# Rig and motion

How a TRELLIS character mesh becomes an animated sprite sheet judged against the pack's own animation. Everything runs
locally on the CPU, costs nothing and sends nothing to a cloud service, except a vendor rig (see Rigged bodies), which
is a paid fal call the creator approves first and which uploads only our own mesh, never a pack file.

Weights, export and round-trip rules for any rig: gm-3d `references/rigging-animation.md`. Frame timing and pixel
standards for the finished sheet: gm-sprite-animation.

**Gate.** Animation waits behind an approved static sprite (SKILL.md). The one exception is the #1202 ticket's: the
tooling may be built and debugged on an existing mesh as a test subject, with no creator review of the result. Only an
approved mesh goes into review media. `run_cells.py` does not check this; you do.

**Modeling and rigging** (creator, 2026-11-22). A hero mesh is a base body: the pack sprite's face, hair, build,
proportions, palette and scale, plain white undergarments, no armour or weapons, in a neutral A-pose. Its review judges
only those. Stance and pose belong here: a stance or pose that differs from the pack's Idle is a stance layer (step 4)
or motion, never a re-generated mesh. Gear (armour, weapons, helmets, robes) is a separate mesh on a hand or body bone
rendered through the same camera so it can be swapped at runtime. `weapon` in `cells.json` attaches a rigid one;
worn gear that bends with the body is not built yet.

## What runs where

| Script | Runs in | Role |
|---|---|---|
| `scripts/motion/run_cells.py` | `gm py --` | Batch driver: one Blender at a time per cell, then scoring and `recipe.json` |
| `scripts/motion/render_motion.py` | Blender | One cell: fit (or reuse the cached fit), skin, motion, render S and SE, write `feet.json` |
| `scripts/motion/fit_rig.py`, `retarget.py`, `handkey.py` | Blender (modules) | Reached through `render_motion.py`; not commands |
| `scripts/motion/score_cell.py` | `gm py --` | Finish frames, `score.py` metrics, loop phase, foot slide -> `scores.json` |
| `scripts/pixel_finish.py` | `gm py --` | Pack-style pixel finish (few colours, cloth on its own ramp); `score_cell.py` runs it for `pixel` |
| `scripts/pixel_finish_c.py` | `gm py --` | Finish C (#1338): hard bands per material, separation lines, darkened outline; `score_cell.py --finish-c` for `pixel.finish: "C"` |
| `scripts/motion/matrix_media.py` | `gm py --` (needs ffmpeg with libx264) | Review matrix: pack column plus at most 10 cells, GIF + MP4, 1x and 4x |
| `scripts/motion/strip.py` | `gm py --` | Quick zoomed strip for looking: `strip.py <cell_dir> <out.png> [rows=1,2] [zoom=3] [ref=<pack sheet>]` |
| `scripts/motion/fit_accuracy.py` | Blender | Landmark error against rigged characters; exits 1 if any case fails |
| `scripts/motion/rigged.py`, `sampling.py` | Blender module / plain | A body that arrives rigged (#1282): its own clip or a plain copy retarget, sampled evenly or on key poses |
| `scripts/motion/handpose.py`, `posekey.py` | Blender module / plain | Hand-keyed key poses on a rigged body (`kind: pose`), eased over every sheet frame |
| `scripts/motion/swing_curves.py`, `swing_chart.py` | Blender / `gm py --` | The swinging arm per frame (rotation step, swing angle, reversals) and its chart |
| `scripts/motion/pose_overlay.py` | `gm py --` | Frame-by-frame silhouettes over the pack clip (pack red, ours cyan) with per-frame IoU |

Blender 4.3 needs the `gm py setup` environment's NumPy and SciPy (the glTF importer needs NumPy too). Use a wrapper
such as `PYTHONPATH=<gm py env>/lib/python3.13/site-packages nice -n 10 blender -b --factory-startup
--python-use-system-env --python-exit-code 1 "$@" < /dev/null` and give its path as `blender` in `cells.json`. Run one
Blender at a time on the NUC.

## Steps (what `render_motion.py` does per cell)

1. **Rig (arm A).** `fit_rig.py` normalises the mesh (front -Y, feet at 0, 1.8 m: bone heat does not solve on tiny
   meshes) and finds joints from 200k surface samples: the centre line between the feet, the crotch where the gap
   between the thighs closes (a hem that flares above the gap counts as cloth; then 0.44 H), ankles and knees on each
   leg's slices (the knee at 53% from ankle to hip), shoulders where the body widens below the head, and wrists and
   elbows along each arm's own connected component (a fused weapon is cut off 0.42 H from the shoulder). A Rigify
   basic-human metarig is moved onto those joints and used directly as the deform rig. `landmarks.png` shows the fit.
2. **Skin.** Bone heat. TRELLIS meshes are not manifold and heat leaves every vertex unweighted, so the fallback
   remeshes a copy into closed voxels, runs bone heat on it and transfers the weights back by nearest face. Below the
   crotch, weight on the other leg's bones moves to this leg's (fused thighs). The fit is cached in
   `<out>/rig_cache.blend` and refitted when the mesh, its turn or `fit_rig.py` changes.
3. **Motion.** `retarget.py` takes a KayKit GLB action or a BVH take. Each bone's orientation is built from joint
   positions only (its direction, plus an axis across the body or the knee or elbow hinge), on the source and on the
   target alike, so the source's rest pose does not matter (Bandai's BVH rest pose lies along +X). A walk take is cut to
   one steady cycle (left heel strike to the next), turned to walk toward -Y and made in place; an attack take is cut
   around its fastest hand movement. Hip travel is scaled by the leg-length ratio, stance width is corrected to the
   target's hips and the loop seam is spread over the cycle. `handkey.py` keys a walk (contact, down, passing, up,
   heel-to-toe roll, hip sway and turn, arms against the legs) and two attacks: `chop`, and `combo` on the pack Attack1
   beat.
4. **Stance.** Kevin (2026-11-22): stance changes belong to the rigging step, not the modeling step.
   `retarget.STANCES` holds additive pose layers: `ssi-barbarian` hunches the chest, pushes the head out, hangs the
   arms in front and crouches 5% of a leg; `ssi-wizard` and `ssi-ranger` turn the torso 35 degrees off the facing,
   bend the knees and hold the arms out, as in those packs' Idles; `ssi-wizard-walk` raises the casting hand ahead
   at face height, as the pack Wizard walks. Every motion source in a batch gets the same layer unless a cell names
   its own.
5. **Feet.** The foot lock keeps each planted ankle on one ground speed (a loop) or in place (an attack). A two-bone IK
   pass then solves thigh and shin to it and lowers the hips when a leg cannot reach.
6. **Render.** S and SE (sheet rows 2 and 1) through the pack camera, with the same projection and scale rule as
   `gpu_bake_rig.py`: the pack's `ref_height` stands `height_px` tall (`fit=1`: the rig's own rest pose in the S view does). `engine=workbench` renders flat
   silhouettes in seconds for scoring; `engine=cycles` renders the review frames.

`score_cell.py` then finishes the frames with `gpu_bake_finish.py` (colour pass against the pack sheet), scores them with
`score.py`, picks a loop's first frame by motion correlation (a walk has no fixed start; an attack is scored as
rendered) and measures foot slide. On contact frames (sole within 1 px of its lowest), it follows the point touching
the ground (heel or ball) and measures how far it strays from the ground's motion: one speed against the facing for a
loop, none for an attack, in pixels at the pack cell.

## cells.json

```json
{"mesh": "assets-local/.../model_mesh.glb", "rotz": 0, "blender": "<wrapper above>", "stance": "ssi-barbarian",
 "model": "TRELLIS multi-view mesh (Stage 1 Warrior, $0.02)", "cost_usd": 0,
 "pack": {"walk": "<pack>/Walk_Shadowless.png", "attack": "<pack>/Attack1_Shadowless.png"},
 "render": {"height_px": 43, "fit": 1, "origin_row": 88, "samples": 32, "supersample": 2, "threads": 6},
 "cells": [
  {"name": "A-handkey-walk", "clip": "walk", "motion": {"kind": "handkey", "params": {"stride": 0.65, "arm": 16}}},
  {"name": "A-kaykit-chop", "clip": "attack",
   "motion": {"kind": "kaykit", "path": "<KayKit>/Rig_Medium_CombatMelee.glb", "action": "Melee_1H_Attack_Chop"}},
  {"name": "A-bandai-walk", "clip": "walk", "motion": {"kind": "bvh", "path": "<mocap>/bandai/<take>.bvh"}}]}
```

- `pack` needs only the clips used. `model`, `cost_usd` and a cell's `arm` go into `recipe.json`.
- `finish`: `"base"` for a base body (white undergarments). The pack colour match paints the pack character's dark
  trousers onto bare legs, so `finish_base.py` matches only the skin, to `pack.idle` (the class's Idle sheet: attack
  sheets carry light, warm effect pixels): each pixel's hue moves toward the pack skin in proportion to its own chroma,
  with one lightness scale, so white undergarments stay white. Never split skin from cloth per pixel: that greyed pale
  skin and erased underwear (Kevin, 2026-11-22). `pack.idle` is required: `run_cells.py` refuses to start without
  it, and the pass fails if either sheet has no skin pixels. The sheet before that pass is kept as
  `out/sheet_finish.png`. Without `finish`, the whole sheet is matched to the clip's pack sheet.
- `pixel`: `{"colours": 8, "cloth": 6, "smooth": true}` runs `scripts/pixel_finish.py` after the colour pass: one
  palette over the whole sheet, `colours` for everything but the cloth and `cloth` for the cloth (14 in all) (the same colours in every frame), a 3x3 median first with `smooth`. This is Kevin's
  pick "B" (hero-finish1-warrior, 2026-11-22: fewer shades, less detail, as the pack). `cloth` renders a cloth mask
  per frame (`mask_<row>_<col>.png`: white where the base-colour texture is pale and unsaturated) and gives the
  undergarments their own colours: on one palette they merge into pale skin. `"weapon": 4` gives the weapon 4
  colours of its own from the same mask frames (the weapon renders red there), and the skin pass leaves it as
  rendered: on the body's palette the Warrior's lit axe blade and wooden haft turned skin and read as a flesh stick
  (#1282 round 2). Masks rendered before this change have no red: delete a cell's `mask_*.png` and `--rescore`. The sheet before it is kept as
  `out/sheet_colour.png`. `render` keys `mask_s` and `mask_v` (0.16, 0.5) set the cloth thresholds; stricter ones
  lose the briefs. `"body_smooth": 5` adds a 5x5 median over the skin alone (not the cloth or the weapon): on the
  Hammer slam, which faces the light, the base body's texture showed through as stray dark and light specks (#1282
  round 5; specks per frame 33 to 21). More Cycles samples (128) did not change them: they are texture, not render
  noise. A median across the weapon as well smeared the haft into skin-coloured fragments.
  `{"finish": "C", "variant": "C1"}` gives the colour pass finish C instead (#1338; `scripts/pixel_finish_c.py`,
  `presets/finish-c.json`): the cell renders crisp (`filter=0.01` and `supersample=1` are added unless `render` sets them: `gpu_bake_finish.py` would box-average a supersample first) with the
  cloth and weapon masks, which become its materials; hard bands per material, 1 px lines where they meet, a darkened
  outline, the clip's pack sheet as the `ssi_tone` colour reference. C4 is the default when `pixel` is omitted; it preserves model albedo hue, keeps detail and omits internal lines. It renders an aligned albedo pass. Old renders need a fresh render before C4 can be scored.
- `render` keys: `rows` (default `1,2`; scoring follows it), `frames` (15), `cell` (128), `height_px`, `ref_height` (the pack's; required
  unless `fit` is 1, which fits the rest pose to `height_px`, as a mesh with no pack does), `fit`, `origin_row`,
  `samples`, `supersample`, `threads`, `filter` (Cycles pixel filter width, 1.5; 0.01 renders without anti-aliasing),
  `sun_elev`, `sun_az`, `sun_energy`, `sky`, `mask_s`, `mask_v` (`mask=1` is added for you when `pixel.cloth` is set or
  `pixel.finish` is `C`). Use the pack class's Stage 1 values
  for `height_px` and `origin_row` (Warrior 43 and 88).
- `motion`: `kind` is `kaykit`, `bvh`, `handkey` or `none` (`own` and `copy` for a rigged cell, below). `loop` defaults to true for a walk and false for an attack.
  `foot_ik` defaults to true (false copies rotations only). `frames: [f0, f1]` overrides the automatic cut. For an
  attack BVH, `seconds` (1.1) and `fps` (30; CMU is 120) size the window.
- Hand-keyed `params`: walk `stride`, `lift`, `bob`, `sway` (fractions of leg length), `yaw`, `lean`, `arm` (degrees),
  `elbow` ([min, max] degrees); attack `keys` (`chop`, `combo`, `cast` for the pack Wizard CastSpell, `bow` for the
  pack Archer QuickShot) and `step`.
- `stance` (top level, or in a cell's `motion` to override it for that cell): a name in `retarget.STANCES`.
- `weapon` (per cell or top level): `{"path": glb, "bone": "hand.R", "length": 0.3, "grip": 0.25, "spin": 0, "roll": 0}`
  puts a separate weapon mesh on a hand bone, its long axis across the fist. `spin` turns it about that axis, `pitch`
  tips its head toward the fingers, `roll` turns it about the hand bone (a bow needs `"roll": 90` to stand upright).
  The Warrior's walk axe hangs down and out like the pack Walk's at `"pitch": 45` and the rig's auto roll plus 40
  (Kevin, 2026-11-23: the forward-pointing axe sat "too high"). Shape keys are dropped (the KayKit bow's `Draw` key
  otherwise kept it in its import pose).

Run from the repository root:

```sh
gm py -- skills/gm-sprite-forge/scripts/motion/run_cells.py cells.json <out> --engine workbench   # fast scoring pass
gm py -- skills/gm-sprite-forge/scripts/motion/run_cells.py cells.json <out> --engine cycles --only A-handkey-walk
gm py -- skills/gm-sprite-forge/scripts/motion/run_cells.py cells.json <out> --rescore   # new finish/pixel, same renders
gm py -- skills/gm-sprite-forge/scripts/motion/matrix_media.py <media> <pack Walk sheet> "Walk" <out>/A-handkey-walk ...
<blender wrapper> --python skills/gm-sprite-forge/scripts/motion/fit_accuracy.py -- fitacc.json 43 <rigged.fbx[:mesh]> ...
```

Each cell directory gets `raw_<row>_<col>.png`, `out/sheet.png`, `scores.json`, `recipe.json` (`ai_generated: true`,
motion licence), `fit.json`, `feet.json`, `landmarks.png` (first fit only) and `render.log`; `<out>/summary.txt` lists
the batch and `run_cells.py` exits 1 if any cell failed. A rerun clears a cell's old results first. `--rescore` keeps
the renders and runs the finish and scoring again (after a new `finish` or `pixel`), rendering only the cloth masks
when `pixel.cloth` needs them and the cell lacks them. It refuses a cell whose mesh, motion, stance or weapon in
`cells.json` changed since its render: render that cell again.
`matrix_media.py` reads `out/sheet.png`, `scores.json` and `recipe.json` from each cell directory.

## Rigged bodies (#1282 bake-off)

**Round scope (Kevin, 2026-11-23; holds for every later rung until he widens it):** a motion round carries exactly
one walk and one basic attack per arm, on the one body under test. No roll, push, block or extra attacks, no second
attack clip in any arm, and no other classes or bodies. The attack recreates the pack's own clip (Warrior: 6Barbarian
Attack1): the same beats, frame count and directions. Post the round as soon as every arm has rendered; the next
motions wait for his pick.

**Recreate the pack's clip, not a look-alike (Kevin, 2026-11-23, every later rung).** Study the pack frames first and
write the key pose of each one down. Then match every arm to those poses: a vendor arm takes its closest clip,
retimed and key-posed onto the pack's frames (`sample: keys`). The control and the plain copy retarget or hand-pose
to the same poses. Keep the pack's frame count, timing and directions. Score every cell frame by frame with
`pose_overlay.py`, and show it beside the pack (pack in column 1) at 1x and 4x. The walk matches the pack's Walk the
same way. For the Warrior (6Barbarian, 15 frames, S = sheet row 2, SE = row 1):

| Frame | Attack1 key pose | `holds` |
|---|---|---|
| 0 | ready crouch, axe low in front | 1 |
| 1 | axe drawn back low | 1 |
| 2 | axe out level at head height (wind-up) | 1 |
| 3-4 | axe high overhead, off arm out; then vertical, torso twisting | 2 |
| 5 | strike 1: diagonal chop to low front, lunge | 1 |
| 6-7 | axe raised again; behind the head, crouch (second wind-up) | 2 |
| 8 | wide horizontal sweep, low lunge | 1 |
| 9 | axe overhead again | 1 |
| 10 | strike 2 down the right side | 1 |
| 11-12 | recovery crouch, axe at waist | 2 |
| 13-14 | settle back to ready | 2 |

Walk: a 15-frame hunched heavy walk, axe low in the right hand, small arm swing; key-posed as 8 phases from the left
heel strike (the frame where the feet are farthest apart), each held 2 frames and the last 1. A one-swing source
replays its wind-up and strike for the pack's second swing (`keys` may repeat a source frame).

Bake-off result (#1282, mean silhouette IoU against Attack1, S / SE): Quaternius sword chop on the mannequin
0.29 / 0.22-0.24, on the Hyper3D rig 0.34-0.35 / 0.28-0.29, and on the Meshy rig (plain copy) 0.33 / 0.25. Meshy's
Double_Combo_Attack scored 0.22-0.23 / 0.02 (it turns away). No library attack reaches the pack's wide overhead arcs
and low lunges; the walks score 0.46-0.60 / 0.39-0.52.

A cell with `rigged` skips steps 1-5 (the top-level `mesh` and `pack` are still required; `recipe.json` names the
rigged file as the cell's mesh): the body arrives rigged (a vendor rig such as Meshy or Hyper3D, or a library
character such as the Quaternius mannequin) and nothing of ours touches the motion but the sampling.

```json
{"name": "A-meshy-combo-keys", "clip": "attack", "model": "...", "cost_usd": 0.8, "licence": "...",
 "rigged": {"path": "<rigged>.glb", "action": "Double_Combo", "hips": "mixamorig:Hips",
            "feet": {"L": ["mixamorig:LeftFoot", "mixamorig:LeftToeBase"], "R": ["mixamorig:RightFoot", "mixamorig:RightToeBase"]}},
 "motion": {"kind": "own", "in_place": true, "sample": "keys", "keys": [0, 2.4, 4.9], "holds": [5, 5, 5]},
 "weapon": {"path": "<axe>.gltf", "bone": "mixamorig:RightHand", "length": 0.75}}
```

- `action` is the action's name, or a part of it that only one action contains (importers add `_Armature`); an
  ambiguous or missing name fails. `colour` (linear RGB) paints an untextured library mannequin flat so the skin pass
  has skin to match.
- `kind: own` plays the file's action as delivered. `kind: copy` (with `path`, `action` or `frames`, `map`: target
  bone -> source bone, `src_hips`) is the plain retarget: each mapped bone takes its source bone's world rotation away
  from the source rest pose, applied to the target's rest bone first turned to point where the source rest bone
  points (a T-pose clip drives an A-pose body), and the hips take the source travel scaled by hip height. No stance,
  no foot lock, no IK. `in_place` removes a clip's straight-line travel and keeps its sway.
  If a vendor exports a clip with the character already lying down in the bind pose, set `reference_frame` to the
  measured upright frame in that same action. The retarget uses its bone directions, facing and hip height; samples
  the clip's original range; and avoids scaling hip travel from ground height. For matching fall and get-up clips,
  use their standing start and standing end respectively, so their downed poses stay in the same facing.
- The body is turned to face -Y from its feet (heel to toe), the source of a copy from its first posed frame or its
  explicit `reference_frame`. The
  weapon's roll is set so it points forward out of the fist at rest (unless the cell gives `roll`), and its `length`
  (sized for a 1.8 m body) is always scaled to the rig's height (Hyper3D's rig comes back about 1 m tall). A rigged
  cell does not inherit the top-level `rotz`.
- `sample`: `even` spreads the sheet's 15 frames over the clip (a loop leaves out its closing frame); `keys` holds
  key poses (`keys` source frames, `holds` sheet frames each, summing to 15) on the pack clip's beats, and may replay
  poses (a one-swing clip swung twice for the pack's two-swing Attack1); `times` gives every frame outright.
- The pack 6Barbarian Walk and Attack1 face about 45 degrees off the travel direction in every row (the Idle does
  not): the rows are right (all 8 Idle rows match the render's), the pack's walk and attack carry a turned stance.

**Vendors (fal, 2026-11-23).** `fal3d.py price` lists `fal-ai/meshy/rigging` at $0.80 and `fal-ai/hyper3d/rigging`
at $0.40 a call, not the model pages' $0.32 and $0.20; book the higher. Meshy (`skeleton_template: mixamo`,
`height_meters`, `enable_animation` with one `animation_action_id`) returns the rig, a walk, a run and the one library
clip as GLB and FBX in about a minute; one clip per call. Hyper3D's `animation_urls` must already be on its own rig
(it does not retarget them): our Quaternius and Bandai FBX clips were rejected with a 422, and its stock presets need
ids from a catalog only a billed call reaches, so the rig alone was taken and played through `kind: copy`. Run one
through the ledger, uploading only our own base-body mesh:

```sh
OGM_FAL_LEDGER=<costs.json> OGM_FAL_STOP_USD=<cap> gm py -- skills/gm-sprite-forge/scripts/fal3d.py run fal-ai/meshy/rigging \
  <out>/gen 0.80 model_url=@<base body>.glb skeleton_template=mixamo height_meters=1.8 enable_animation=true animation_action_id=92
```

**Many library clips in one call (#1282 round 3).** `fal-ai/meshy/rigging/multi-animation` rigs once and returns up to
10 library clips (`animation_action_ids`, request order, files `animations_<i>_animation_glb.glb`, action
`Armature|<Name>|baselayer_Armature`): $0.20 plus $0.12 a clip on the model page, $0.80 in `fal3d.py price`; book the
higher ($1.40 for 10). Ten clips took 90 s. Names and ids come from the library table
(https://docs.meshy.ai/en/api/animation-library); guarded walks: 21 Walk_Fight_Forward, 119 Slow_Orc_Walk,
559 Sneaky_Walk, 560 Spear_Walk, 112 Monster_Walk, 524 Cautious_Crouch_Walk_Forward; weapon attacks: 4 Attack,
92 Double_Combo_Attack, 105 Triple_Combo_Attack, 128 Heavy_Hammer_Swing, 237 Charged_Axe_Chop, 238 Axe_Spin_Attack,
242 Charged_Slash.

```sh
... fal3d.py run fal-ai/meshy/rigging/multi-animation <out>/gen 1.40 model_url=@<base body>.glb skeleton_template=mixamo \
  height_meters=1.8 'animation_action_ids=[21,119,559,560,112,4,128,237,242,105]'
```

Guarded stepping in long mocap takes (LaFAN1 joint names, centimetres, 30 fps; the fight takes are
`fight1_subject{2,3,5}.bvh` in the LaFAN1 zip): `motion/bvh_track.py` dumps their joints and `motion/guard_walk.py`
ranks one-cycle windows by forward lean, a low head and both hands up in front, keeping steady forward travel with the
toes along it; the three fight takes give 69 such cycles.

```sh
<blender wrapper> --python skills/gm-sprite-forge/scripts/motion/bvh_track.py -- tracks.json fight1_subject2.bvh fight1_subject5.bvh
gm py -- skills/gm-sprite-forge/scripts/motion/guard_walk.py tracks.json cycles.json [--top 12]   # every field in cycles.json
```

A cycle's `f0` and `f1` are the take's own frame numbers: play it as `kind: copy` with `path` the take,
`frames: [f0, f1]`, `in_place` and the LaFAN1 names in `map` (mixamo `LeftToeBase` is LaFAN1 `LeftToe`). The Synty Goblin Locomotion walk (owned, local only) maps
onto the Meshy rig by name (Shoulder/Elbow are the upper arm and forearm, Ankle the foot, Ball the toe).

100STYLE (CC BY 4.0, Geno skeleton from `orangeduck/100style-retarget`) uses the same names but 60 fps and `ToeBase`,
and its BVH zip is 4.7 GB: fetch only the styles you need (`<Style>_FW.bvh` is the forward walk) with HTTP range reads
of the zip. Then `gm py -- skills/gm-sprite-forge/scripts/motion/trim_bvh.py <in> <out> 1200 2400` cuts a window
at 30 fps with LaFAN1 toe names, so `bvh_track.py`, `guard_walk.py` and the LaFAN1 `map` work unchanged.

Check every cell frame by frame against the pack clip: `gm py -- skills/gm-sprite-forge/scripts/motion/pose_overlay.py
<out.png> <pack sheet> <cell_dir> ... [--rows 1,2] [--zoom 3]` lays each frame's silhouette over the pack's (pack red,
ours cyan, both white) and writes the per-frame IoU to `<out>.json`.

## Hand-keyed attacks (#1282 round 2)

Kevin (2026-11-23) on every round-1 attack: they "glitch back and forth instead of being a large swing with follow
through". What caused it, measured on the swinging arm (world rotation per sheet frame and the hand's swing about the
shoulder):

- **Not quaternion sign flips in the sources:** the Quaternius clip has no keys on flipped hemispheres. The plain copy
  did key consecutive frames on opposite hemispheres; with constant keys that changes nothing on screen, but every
  keyed quaternion now takes the previous key's side (`sampling.compatible`), so no interpolation can spin the long way.
- **A strike drawn in one frame.** Even sampling of a 30 fps clip on 15 frames put the arm's 150-200 degree strike
  between two sheet frames: the axe pops from overhead to the ground with nothing between.
- **Twist from rest (round 2's own first keys).** Aiming an arm by the shortest rotation from its rest direction
  (hanging down) has no stable axis when the arm is raised overhead, nearly opposite: the swing curves showed the
  forearm turning 162 degrees in one frame. `handpose.py` aims each bone from its previous frame instead, and the
  hand turns at most 128 degrees in the strike frame. A haft keyed nearly along the forearm is unstable the same way
  (it is squared to the forearm): turn the axe through the side between wind-up and strike, not end over end.
- **Replayed poses.** Key-pose stepping replayed the wind-up for the pack's second swing, so the axe snapped strike,
  wind-up, strike; the Quaternius clip's own recovery also lifts the hand back up through the front.

So an attack is hand-keyed as **one continuous arc**: `motion.kind: pose` on a rigged body (no mocap, no retarget). Key
poses sit on the sheet's own frames (`t` 0-14) and every frame between two keys is drawn from them with the segment's
easing (`in` into the strike, `out` into the wind-up and the follow-through, `io` for the draw and the recovery), so
the axe passes through every frame, one way. Write the full pose at key 0; later keys name only what changes.

```json
"motion": {"kind": "pose", "bones": {"hips": "mixamorig:Hips", "spine": ["mixamorig:Spine", "mixamorig:Spine1", "mixamorig:Spine2"], "...": "..."},
           "keys": [{"t": 0, "pelvis": 10, "torso": [5, 15, 0], "hips": [0, 0, -0.07], "foot_l": [-0.06, 0.16, 0],
                     "foot_r": [0.06, -0.14, 0], "arm_r": [0.3, 0.45, -0.85], "fore_r": [0.1, 0.85, -0.45],
                     "axe": [-0.5, 0.6, -0.6], "arm_l": [-0.35, 0.2, -0.9], "fore_l": [-0.2, 0.6, -0.75]},
                    {"t": 4, "ease": "out", "torso": [35, -14, -10], "arm_r": [0.25, -0.3, 0.9], "...": "..."}]},
"rotz": -45
```

- Directions are `[right, forward, up]` in the body's frame; arms and the axe turn with the torso. `axe` sets the
  hand so the weapon points that way, wrist straight along the forearm. `pelvis`, `torso` ([turn right, lean
  forward, lean right]) and `head` are degrees; `hips` and `foot_*` are metres for a 1.8 m body. The feet hold the
  stance and the legs reach them by a two-bone solve (knees forward), so a crouch or lunge does not slide them.
- `bones` maps every role (`handpose.ROLES`) to the rig's bones. A cell's `rotz` turns the keyed body afterwards:
  the pack's Attack1 faces 45 degrees right of its row (`-45`).
- Two opposite directions in neighbouring keys fail: add a key between them to say which way round the swing goes.
- Check the keys with `swing_curves.py` before rendering (seconds, no render): a swing that reverses, or a bone that
  turns more than about 130 degrees in a frame, needs a key between.
  `<blender wrapper> --python skills/gm-sprite-forge/scripts/motion/swing_curves.py -- cells.json <cell name> <out>.json` per cell, then
  `gm py -- skills/gm-sprite-forge/scripts/motion/swing_chart.py chart.png <out>.json ...` draws them side by side.
- Block the arc in `workbench` and look at a 3x strip beside the pack before Cycles. The S camera looks down the
  forward axis: a strike or follow-through pointed forward is foreshortened and hides in front of the body. Swing it
  out to the side (as the pack's wide sweeps), with straight elbows through the strike.

## Files stay local

Outputs embed pack pixels (the colour pass and the matrix's pack column) and some motion is non-commercial: write
`<out>` and media under `assets-local/` (for example `assets-local/experiments/sprite-pipeline/hero-s2/`), never in the
repository, and never send them to a cloud service. Creator review media go only through the review lane.

## Motion sources and licences

Keep mocap under `assets-local/experiments/sprite-pipeline/hero-s2/mocap/` in folders named `cmu/`, `bandai/` and
`lafan1/`, with their licence files: `run_cells.py` reads the licence for `recipe.json` from that folder name (or
`kaykit` in the path), and writes `unknown` otherwise.

| Source | Licence | Notes |
|---|---|---|
| KayKit Character Animations (owned) | CC0 | Rig_Medium GLBs; chunky proportions (arms held wide) |
| Quaternius Universal Animation Library (owned) | CC0 | Push, locomotion and upright hit-reaction clips |
| Fab Combat Knockdown & Recovery (owned) | Fab Standard, NoAI | Local use only; UE5 Manny FBX fall and recovery pairs. Set the cell's `licence` explicitly. |
| CMU mocap (BVH mirror `una-dinosauria/cmu-mocap`) | free for any use | 120 fps; the cycle is picked automatically |
| Bandai Namco Research Motion | CC BY-NC 4.0 | styled walks (giant, proud, ...) and slashes; rest pose along +X |
| LaFAN1 (Ubisoft) | CC BY-NC-ND 4.0 | ND: retargeted output stays private, never in shared media |
| 100STYLE | CC BY 4.0 | walk styles only; retargeted BVH zip 4.7 GB, range-fetch single styles (#1282) |
| Hand-keyed (`handkey.py`) | own | the only source tuned to the pack's timing |

## Add missing moves to an approved character

Carry forward the approved body, rig, camera, pixel scale and finish. Make each new motion a `copy` or `own` cell,
with the licensed source clip named in the recipe and `"weapon": null` on each swappable base-body cell. Render
all eight rows (`0,1,2,3,4,5,6,7`) independently. For a pack with 15 columns, sample 15 frames evenly. Set `loop`
only for cycling clips (for example a push loop); a one-shot includes its final pose. Keep the clip's measured
duration in the batch manifest, so light hits, heavy falls and recoveries retain their different playback rates.

For a move the pack lacks, use its closest motion as `pack[clip]` in the cells file, such as a walk for a push or
a death fall for a knockdown. Set `clip: "walk"` for the push loop so `run_cells.py` scores loop phase and foot slide.
The score against a different movement is diagnostic. Inspect the original and new sheet side by side at native
scale and nearest-neighbour enlargement. Check every row for nonempty frames and clipped limbs. For a fall and
recovery pair, check that the final downed pose and first recovery pose agree at the same camera and ground anchor.
Also show consecutive full clips in a transition strip, keeping their distinct source durations. Record any visual
discontinuity before review. Reuse already approved moves and media in the list.

## What the rounds taught (any game)

The full rounds, numbers and verdicts that taught these are a game's own record: Dusk Helm's are in Open-Games
`docs/dusk-helm/hero-motion.md`.

- **Pick the clip, not the tuning.** Professional animator or mocap clips, played through the plain name-mapped
  retarget (`kind: copy`, or `kind: own` for a rigged body's own library) and sampled evenly as delivered, were the
  first motion the creator approved. Every round that added our own layers (stance, IK, foot lock, hand keys, retime,
  key-pose resampling) was rejected. When a move reads wrong, find another clip.
- **Scores did not predict the verdict.** Motion correlation and foot slide ranked cells the creator rejected; look at
  phone clips beside the pack's own clip before posting a round.
- **A stance layer fits one clip, not a class.** An Idle stance can raise one walk and lower another (a pack caster
  walks with its casting arm raised); give such a clip its own layer in the cell's `motion`.
- **The weapon is a separate fix.** Attach it on the hand bone, never fused into the body; size it to the pack clip,
  not the default. For an attack set `"pitch": 90`, `"roll": 0` (the haft continues the hand bone), then measure the
  blade's turn about the haft and add it to `spin`:

  ```sh
  <blender wrapper> --python skills/gm-sprite-forge/scripts/motion/render_motion.py -- <dir> <dir>/spec.json \
    frames=60 blade_only=1 engine=workbench          # writes <dir>/blade.json, renders nothing
  gm py -- skills/gm-sprite-forge/scripts/motion/blade.py <dir>/blade.json   # "spin -106 deg (faces 0.82 of the swing)"
  ```

  `blade.py` points the edge along the head's motion, weighted by speed squared so the strike decides. The spin is per
  clip; measuring again should print about 0. A head symmetric about its haft (double-bit axe, sword) has no single
  edge: set `spin` by eye.
