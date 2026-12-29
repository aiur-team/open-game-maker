---
name: gm-3d
description: Load for any 3D model, rig or animation work - picking or adapting a pack model (KayKit, Synty, Kenney, Quaternius, Hivemind, Leartes), authoring or fixing a mesh in headless Blender, LODs, poly and texture budgets, texel density, skinning, retargeting clips (Mixamo, KayKit, mocap), exporting GLB, or a render on the NUC or the PC studio. Owns the budgets, the rig and clip contract and the export gates; three.js runtime detail lives in the vendored threejs skills.
---

# Game Maker 3D

Blender does offline work: meshes, materials, rigs, clips, GLB export, stills and turntables. Three.js does the runtime.
Never rebuild offline authoring in Three.js, and never put game rules in a Blender script. Every model ends as a GLB
that passes the gates below and has been looked at.

## 1. Packs first, then adapt, then make

1. **Search the library:** `gm assets search "<words>"` (add `--set <set>` when `gm.lock.json` names a set), then
   `gm assets info <id>`. The card lists triangles, bounds, footprint, materials, rig id and clips. Compare candidates
   under one light with `gm assets sheet <id...> --out lineup.png` and look at the result (gm-assets).
2. **Adapt a clone:** to recolour a model or put a prop on a joint, use `gm assets variant` (gm-asset-variants). For a
   modular kit, follow its set skill (`gm-set-<set>`) and pack doc.
3. **Make one** only when nothing fits: procedural Blender (this skill), `vendor/anymachine/SKILL.md` for a machine or
   moving prop, or `vendor/anykit/SKILL.md` for a kit of generated props. fal image-to-3D is an Executor host step (`gm-image-mock`,
   Generation) through the `gm-sprite-forge` ledger (`references/gpu-bakeoff.md`, Arm E). Workers write the call.
4. **Register** every derived or made model: `gm assets register <glb> --made-by-agent --from <source-id>`. Record AI
   generation in its metadata.

Creator rules that decide the pick (do not reopen them). Read the game's own with `gm prefs list` first.
- Liking a pack is not approval to use it in a game. A game takes only models that match its own style and camera
  (creator, 2026-11-29). New 3D packs become New Game visual options before any game pulls them in (2026-11-27).
- A pack can be right for one asset kind and wrong for another (2026-11-24). Pick per kind, from a lineup, and record
  the finding in the pack doc.
- In a pixel-art game, the game's own sprite set stays primary. A 3D pack model only fills a gap, and it reaches the
  game through the 3D→pixel pipeline in `gm-sprite-forge` with the crisp finish (preference `pixel-finish`).
- Rights: the broker refuses a pack whose rights lack `style-reference`; some licences ban AI reference use (the pack
  doc says which), so never send those files to image generation or fal. Never upload any paid-pack file. Keep paid
  sources and derivatives in `assets-local/` (gitignored).

## 2. Budgets

Pick the tier from the camera, not from how much detail a model could hold. Numbers, texel density, the LOD chain and
the limits `gm build assets` enforces are in [budgets](references/budgets.md). The short version:
- A mobile character is 3–15k triangles. A prop is 0.1–5k. The whole boot set is at most 300k triangles and 2 MiB on the
  `mobile` tier.
- Textures are at most 2K at source. The `mobile` build tier resizes them to 1024 and `low` to 512.
- Each LOD cuts about 50% of the triangles. `check_glb.py` wants LOD1 at 15–40% of LOD0.

## 3. Author deterministically (headless Blender)

- **Invocation:** `blender -b --factory-startup --python-exit-code 1 --python script.py -- <args> < /dev/null`. The
  exit-code flag must come before `--python`, or a Python exception still exits 0. The NUC has Blender 4.3.2. It needs
  the `gm py setup` NumPy for the glTF importer; the wrapper is in `gm-sprite-forge/references/rig-motion.md`.
- **Scripts:** a script opens one exact input and fails on a missing input. It seeds any randomness, sets units (1 unit =
  1 m) and transforms, names the important objects, sets the renderer and camera explicitly and writes to an explicit
  path. Run each script twice: the output must not change.
- **Pack conversion:** convert FBX, OBJ, DAE or BLEND with `scripts/assets/blender_fbx_to_glb.py --input <src> --output
  <glb> --normalize --report facts.json`. Set `--scale` deliberately: some packs ship centimetres, others metres
  (the pack doc records it). To card a whole pack, run `gm py -- -I scripts/assets/preprocess_3d.py --pack <id>`.
- **Item prep:** use real metres from a looked-up height (a mug is 0.095 m, a door 2.0–2.1 m, an adult 1.6–1.9 m). The
  origin is bottom-centre (min Y = 0 in glTF Y-up, centred on X and Z). The whole set shares one forward axis, recorded
  beside it. Rotate and scale the mesh data, never the object. Drop a generator's framing rotation before you turn the
  mesh. To build a Unity pack's prefab or scene into one model, run `gm packs assemble <pack> <path> --list`, then run
  it again with `--id <slug> --title <title> [--object <name>]`. No gm command reads Unreal content yet; Unreal goes
  through the PC studio (section 7).
- Blender MCP is optional operator tooling. Never install its add-on, edit MCP config or make a build depend on it.

Stylised goo shading: [matcap](references/matcap.md).

## 4. Rig, skin and animate

The skeleton rules, weights, clip names, loop and contact-frame contract, the attack frame data and every retarget
route (KayKit, Mixamo, Quaternius, mocap BVH, three.js `SkeletonUtils.retargetClip`) are in
[rigging and animation](references/rigging-animation.md). The gates that matter most:
- **Weights:** at most 4 influences per vertex, normalised to 1.0. Every vertex has a weight. Rigid gear binds to 1 bone.
- **Skeleton:** one root. Scale 1 and no rotation on the armature object. Retarget only when rig ids match, or through
  an explicit bone map plus per-bone offsets.
- **Clips:** every clip is named. Locomotion and idle loop with no pop at the seam and no root drift. A one-shot holds a
  named end pose. Contact frames are measured, never guessed from the duration.
- **Approved hero motion:** pro clips through a plain name-mapped retarget, with no stance layer and no IK. The creator
  rejected generated and hand-keyed motion on core #1282. Wait for an approved static sprite before animating anything
  bound for a sprite (gm-sprite-forge).

## 5. Gate the export

1. **Measure:** `python3 -I scripts/assets/check_glb.py --budget low|medium|high --texture-cap 2048 --height <m>
   --require-lod1 <item.glb>` exits 1 on any failure. Keep its JSON beside the item. `--lineup` prints to-scale
   positions and a scale bar for the set still. `--jobs prep.json` resumes a batch without redoing finished items.
   Add `--rig` for anything skinned (influences, unweighted vertices, roots, bone and clip lists, and the
   `<name>.clips.json` contact and cancel frames) and `--texel [--texel-min <px/m>]` for texel density.
2. **Validate:** `gm assets validate <item.glb>` runs the Khronos glTF validator and exits 1 on any error.
3. **Round trip:** reimport the GLB into an empty Blender scene. Assert the triangle count per LOD, the bone names, clip
   names and lengths, and the image count, and check the height is within 1% with nothing below Y = 0. Script it;
   `references/rigging-animation.md` has the asserts.
4. **Build tiers:** in the game, `gm build assets --tier desktop,mobile,low --budget mobile --json` simplifies to 50% and
   25% (meshopt), resizes textures and fails any budget overrun. Fix the source; never raise the limit. With `--lod` it
   also writes a LOD1 per tier (about a quarter of that tier's triangles) for each unrigged model of 1,000 triangles or
   more that is not packed into a kit. Load it with `assets.lod(id, [switchMetres])`, which returns a `THREE.LOD`. LOD
   files count toward the tier's budget.
5. **Perf:** `gm perf --device iphone13` on the built game. A new model must not push phone load time or the budget
   past its limit.

## 6. Look at it (verification)

- **Diagnostic renders:** neutral world, explicit lights. Clay, wireframe, UV checker and material views from the front,
  side and three-quarter angles at gameplay size. A turntable keeps the object fixed and moves the camera by a known
  angle per frame. Encode locally with FFmpeg, then confirm H.264, `yuv420p`, the expected duration and size, and `moov`
  before `mdat` (`ffprobe`).
- **Rigged models:** an extreme-pose sheet (arms up, deep squat, twist, each attack's contact frame) plus every clip at the
  game camera. Look for candy-wrapper twists, collapsing elbows and knees, floating or sliding feet, gear clipping
  through the body, and a pop at a loop seam.
- **In game:** `gm run --frames 0,2,5 --record 6s --out shots/`, then `gm shot --sheet shots/`. Judge it against the
  reference as in [reference-qa.md](references/reference-qa.md) (matched views, limits, ranked defects), and before
  anything goes to the creator, run **gm-verify**. Show options as
  in-game renders, never isolated turntables alone (preference `disliked-look-in-game-renders`).

## 7. Where heavy jobs run

The NUC hosts game servers. Every Blender, Unity or Unreal job runs in `systemd-run --user --slice=ogm-heavy.slice -p
OOMScoreAdjust=800 ...`, one heavy editor at a time, with at least 8 GB of memory and swap free (`free -g`). Big
scratch goes under `~/.cache`, never `/tmp`. The PC (RTX 4080) is the render studio for GPU Blender, Unity and Unreal
pack stills and trailers. It is an Executor host step: workers write a render spec, check it with `python3 -I scripts/assets/render_spec.py
check spec.json` and attach it to the ticket; the Executor runs `render_spec.py run spec.json`, which goes over SSH
through `gpu-run` with the game guard. Detail: [host renders](references/host-renders.md).

## Runtime (three.js), load on demand

| Step | Skill under `.claude/skills/` |
|---|---|
| loading a GLB, its clips, Draco or meshopt | `vendor/gamedev/threejs-gltf-loading/SKILL.md`, `vendor/threejs/threejs-loaders/SKILL.md` |
| mixer, crossfades, cloning skinned models | `vendor/threejs/threejs-animation/SKILL.md` |
| lights and colour space | `vendor/threejs/threejs-lighting/SKILL.md`, `vendor/gamedev/threejs-materials-lighting/SKILL.md` |
| materials and textures | `vendor/threejs/threejs-materials/SKILL.md`, `vendor/threejs/threejs-textures/SKILL.md` |
| scene, renderer, loop; cameras | `vendor/gamedev/threejs-scene-setup/SKILL.md`, `vendor/gamedev/camera-systems/SKILL.md` |
| instancing, LOD switching, draw calls | `vendor/threejs/threejs-performance/SKILL.md` |

## Worked example

The local example builds a procedural bevelled cube with a ring and three coloured axis markers, renders a short
Workbench turntable and writes `assets-local/sets/examples/gm-3d/turntable.mp4`. It contains no downloaded asset.

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § 3D to 2D](../gm-core/references/external-resources.md#3d-to-2d).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm assets info`, `gm assets register`, `gm assets search`, `gm assets sheet`, `gm assets validate`, `gm assets variant`, `gm build assets`, `gm packs assemble`, `gm perf`, `gm prefs list`, `gm py`, `gm py setup`, `gm run`, `gm shot`.
