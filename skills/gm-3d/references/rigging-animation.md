# Rigging and animation

The rules for a skinned model and its clips, from the Blender file to a three.js `AnimationMixer`. When a 3D rig
renders into a sprite sheet (the hero pipeline, `run_cells.py`, finish C), use `gm-sprite-forge/references/rig-motion.md`.
This file covers the rig and clips any 3D game ships.

## Skeleton

- **One root.** Control bones and IK targets must not become extra roots: delete unweighted controls or parent them
  under the root. Export deform bones only: the glTF exporter's `export_def_bones=True`.
- **Armature object:** scale 1, rotation 0, origin on the floor between the feet. FBX drops the armature object's scale,
  so apply it to the bones and vertices first. `transform_apply` does nothing while an action is assigned: detach the
  action, apply, then reattach, and assert that the bone data changed.
- **Names:** stable and unique, with no `.001` suffixes. three.js `GLTFLoader` sanitises node names
  (`mixamorig:Hips` loads as `mixamorigHips`), so a bone map must use the loaded names. Print them with
  `skinnedMesh.skeleton.bones.map(b => b.name)`.
- **Sockets:** gear and props attach to named joints. A kit's socket names are in its pack doc
  (for example `handslot.r` and `handslot.l`). For a new rig, add a socket bone per attach point with +Y along the grip.
- **Rig id:** two skeletons share clips only when their rig id matches (`gm assets info` prints it; check it before
  gm-set-kaykit's `clip-retarget` card). A similar joint list is not proof.

## Weights

- At most 4 influences per vertex (glTF `JOINTS_0`/`WEIGHTS_0`; the exporter's `export_all_influences=False`). Each
  vertex sums to 1.0. Blender normalises when it evaluates, but the file carries the raw values: normalise with
  `bpy.ops.object.vertex_group_normalize_all` and limit to 4 with `vertex_group_limit_total(limit=4)` before you export.
- **No unweighted vertices.** In Blender they stay put; in the engine they collapse to the origin. Assert every vertex
  of a skinned mesh has at least one group.
- **Rigid parts:** armour plates, weapons and helmets bind 100% to one bone, or attach to a socket as a separate mesh.
  The creator wants every piece of gear as a separate, swappable layer (2026-11-22).
- The Armature modifier comes before Subdivision in the stack, or the rig bends interpolated weights.
- **Candy-wrapper forearm:** linear blend skinning squeezes the skin when a limb twists more than about 90°. Add a twist
  bone at about half the forearm's twist, or widen the weight blend. Left and right bone rolls often differ, so never
  copy a rotation across sides.
- **Verify** with an extreme-pose sheet: arms overhead, deep squat, 90° torso twist, each attack's contact frame, from
  the front and three-quarter views. Collapsing elbows and knees, a crushed shoulder, cloth through the body or a
  stretched crotch are blockers.

## Clips (the contract a game reads)

- **Names:** use the set's vocabulary when it has one (KayKit `kaykitVocabulary`); otherwise use `Idle`, `Walk`, `Run`,
  `Attack_<name>`, `Hit`, `Death`, `Block`, `Dodge_<dir>`, `Jump_Start`/`Jump_Idle`/`Jump_Land`. One action per clip,
  with a deliberate frame range.
- **Rate:** author and sample at 30 fps (Mixamo exports 30). Set `fps` and `fps_base` together (`fps_base=1`).
  Export with sampling forced, so constraints and IK bake into the deform bones. Keep the unbaked master `.blend`.
- **Loops:** Idle, Walk and Run loop. The last frame must not duplicate the first (that doubled frame makes a hitch).
  Check the seam at the game camera with the clip playing three times. Look for a pop, foot slide or root drift.
- **In place or root motion:** web games here move the character in code, so locomotion is in place. Record each
  locomotion clip's ground speed in m/s (stride length × cycles per second) and set
  `action.timeScale = moveSpeed / clipSpeed`, so feet don't slide. Mixamo: tick "In Place" before you download.
- **One-shots** (attack, hit, death) do not loop: set `action.setLoop(THREE.LoopOnce)` and `clampWhenFinished = true`,
  and hold a named end pose when the vocabulary has one.
- **Contact and event frames** (foot plant, hit, release, cast) are measured from the motion, such as the fastest hand
  frame or the lowest sole, never guessed as a fraction of the duration. Store them in `<name>.clips.json` beside the
  GLB, so gameplay code reads the frame rather than a constant:
  `{"fps": 30, "clips": {"Attack_Slash": {"contact": [9], "cancel": 14}}}`. `check_glb.py --rig` fails a frame outside
  its clip, a cancel before the first contact, a name that is not a clip, and an `Attack*` clip with no contact (or
  no `clips.json` at all).
- **Crossfades:** 0.15–0.25 s between locomotion states and 0.05–0.1 s into an attack or a hit. A long fade into an
  attack delays its contact frame and feels unresponsive. Runtime API: `vendor/threejs/threejs-animation`.

### Attack clips

Frame data (startup, active, recovery, cancel window, hit-stop) is gameplay's call: `gm-combat`
(`references/move-frames.md`) sets the numbers and `gm-game-feel` sets the feedback. The clip has to make those numbers
possible:
- Hold an anticipation pose for at least 2 frames before the swing, and let the swing overshoot and settle over 4–8
  frames. A pose-to-pose clip with no ease reads as a teleport.
- Mark the contact frame and the earliest cancel frame as events. Gameplay fires damage, hit-stop, flash and sound on
  the contact event, so none of them is baked into the clip.
- If gameplay retimes a move, change `action.timeScale` or trim the clip's range. Never stretch it unevenly in code,
  because that moves the contact frame. Re-measure the event after any retime.
- Hit-stop freezes the presentation: set `mixer.timeScale = 0` on the attacker and the target for the stop, then
  restore it. A mixer that stays frozen is the usual bug, so restore it in a `finally` path.

## Retarget routes

| Source | Target | Route | Effort |
|---|---|---|---|
| KayKit clip library | KayKit character with the same rig id | `createRiggedCharacter` and the `clip-retarget` card (gm-set-kaykit) | none |
| Mixamo clip | Mixamo-rigged mesh | play the clip as is (same bone names) | none |
| Quaternius UAL, Rokoko free packs | Mixamo-like humanoid | name map only | low |
| Any humanoid with a different rest pose or scale | three.js runtime | `SkeletonUtils.retargetClip(targetSkinnedMesh, sourceSkeleton, clip, { names, localOffsets, hip, scale, fps: 30 })` | medium |
| BVH mocap (CMU, Bandai, 100STYLE) | any rig | retarget in Blender and bake to the target's deform bones; the sprite path uses `gm-sprite-forge` `retarget.py` | high |
| A mesh without a rig | — | Mixamo auto-rigger (manual web upload; only for meshes we own, never a paid pack file), Mesh2Motion (MIT, CC0 clips), or the sprite pipeline's `fit_rig.py` | medium |

three.js retarget pitfalls:
- Create the mixer on the target `SkinnedMesh`, not on `gltf.scene`. The retargeted clip addresses that mesh.
- Renaming tracks (stripping `mixamorig`) without per-bone `localOffsets` twists the arms and flips the legs whenever
  the rest poses differ. Compare the T-pose or A-pose of both rigs first.
- Mixamo FBX is in centimetres (scale 0.01). Pass `scale` so hip translation matches the target's leg length, or the
  character skates or sinks.
- Clone every skinned instance with `SkeletonUtils.clone`. A plain `clone()` shares one skeleton between copies.

Clip sources (research of 2026-11-24, on the `research` branch, not main):

| Source | Licence | Skeleton | Has |
|---|---|---|---|
| [Mixamo](https://www.mixamo.com) | free in games; raw clips not redistributable | Mixamo | the widest set: guarded walks, overhead strikes, block, roll, casts, bow; manual web download, one clip at a time |
| [KayKit Character Animations](https://kaylousberg.itch.io/kaykit-character-animations) (on disk, `assets-local/packs/kaykit-character-animations`) | CC0 | KayKit Rig_Medium/Large (chibi proportions) | 1H/2H chops, block, dodges ×4, bow draw/release, spellcasting, hits, deaths |
| [Quaternius UAL](https://quaternius.com/packs/universalanimationlibrary.html) (Standard on disk) | CC0 | humanoid close to Mixamo | locomotion, `Sword_Attack`, `Roll`, simple spells |
| [Kevin Iglesias free samplers](https://kevdev.itch.io/human-melee-animatons-free) | free sampler | Unity/Godot humanoid | the only free clips with male and female versions: melee, archer, spellcasting |
| [100STYLE](https://www.ianxmason.com/100style/) | CC BY 4.0 (credit "The 100STYLE Dataset - Ian Mason") | 28-bone BVH, 60 fps | 100 walk styles (`Crouched`, `BentForward`, `ShieldedLeft`) |
| [Rokoko free packs](https://www.rokoko.com/resources/rokoko-mocap-13-free-fight-animations) | any project | Mixamo | fights, walks, runs, idles |

Keep every source file in `assets-local/`. Video-to-mocap (FreeMoCap and similar) is parked until the creator asks
(2026-11-24).

## Export and round-trip asserts

`check_glb.py --rig` checks the weights, roots, armature transform and clip names of the written GLB without Blender.
Use the glTF exporter, not FBX, for anything three.js loads: `bpy.ops.export_scene.gltf(filepath=..., export_format='GLB',
export_animations=True, export_animation_mode='ACTIONS', export_force_sampling=True, export_def_bones=True,
export_all_influences=False, export_apply=False)`. Then reimport the GLB into a factory-startup scene and assert:
- the triangle count per mesh and LOD equals the count before export;
- the bone names and count are the same;
- every expected action is present, with its length in seconds within one frame (a one-frame shift is common, so
  check offsets of -1, 0 and +1);
- the height is within 1% of the target and nothing sits below Y = 0 in the rest pose;
- no vertex has more than 4 weights or a weight sum off 1.0 by more than 0.01.

If FBX is required, as for a Unity or Unreal import on the PC studio: an action that keys a deleted bone is dropped
without a warning, `use_selection=True` with a hidden armature writes meshes and no bones, and `bake_anim_simplify_factor`
above 0 resamples the motion. Count `AnimationStack` entries in the written file, one per clip.

Sources: [6xvl/blender-skill](https://github.com/6xvl/blender-skill) (FBX and weight traps),
[majidmanzarpour/blender-game-skills](https://github.com/majidmanzarpour/blender-game-skills) (gated phases, round
trip within 1%, 4 influences), [three.js retargeting example](https://github.com/mrdoob/three.js/blob/dev/examples/webgpu_animation_retargeting.html),
[Paprika3D Mixamo retarget guide](https://paprika3d.com/docs/guides/threejs-retarget-mixamo-animation),
[glTF skins tutorial](https://github.com/KhronosGroup/glTF-Tutorials/blob/main/gltfTutorial/gltfTutorial_020_Skins.md),
[Mesh2Motion](https://mesh2motion.org/).
