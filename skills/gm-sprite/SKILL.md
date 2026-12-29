---
name: gm-sprite
description: Load for any 2D sprite or sprite-animation work - a new walking character, making, generating, fixing or reviewing a character, enemy, prop or effect sheet; walk, run, idle, attack, hurt or death cycles; frame counts and timing; syncing sprite frames to attack frame data; hit reactions drawn on sprites; layered 2D gear; pixel-art quality (scale, palette, shading, outline); sheet packing and engine export; or a creator note such as "the walk looks stiff", "the swing glitches", "the sprite looks blurry or fuzzy".
---

# Sprites

A sprite reads at game size, in motion, on a phone. Plan each action as key poses on a frame budget, build it from the
cheapest source that can match the game's art, and prove it with the frame tools and an MP4 at 1x. This skill owns the
2D craft; `gm-sprite-forge` owns the pack-clone and 3D-to-2D pipeline, `gm-combat` the move frame data, `gm-game-feel`
the runtime feedback (hit-stop, flash, shake), `gm-vfx` authored effects.

## Pick the source (stop at the first that fits)

| Order | Source | Use |
|---|---|---|
| 1 | a pack sheet (`gm-assets`, the game's `gm-set-<set>`) | `gm assets search`, `gm assets sheet` lineup; pixel art starts from packs |
| 2 | a variant of a pack sheet | palette swap, added part, trimmed action (`gm-asset-variants`) |
| 3 | `lane:clone` render from a 3D model | must match a pack exactly (`gm-sprite-forge`, `gm sprite from-model`) |
| 4 | generated art | no pack has it. A character that walks: [new-character.md](references/new-character.md); a prop or effect sheet: `vendor/sprite-forge/generate2dsprite`. Images only through the broker (`gm-asset-variants`, Generation) |
| 5 | art written as code | `vendor/sprite-forge/codeart2d`, explicit last resort; say so in the ticket |

Effects (slashes, dust, sparks, muzzle flashes) are their own sheets or Effekseer files on their own layer, never drawn
into the body sheet: pixelfx first (`gm-assets`, Pixel art), then `gm-vfx`. A clip the creator supplies is a reference
to study (`gm-image-mock`); the tool that cuts one into frames is not in the pack (`vendor/sprite-forge/CHANGES.md`).

## Plan the action before making frames

Write one line per action in the ticket workpad: role, `loop` or `oneshot` (hold last frame), frame count, ticks per
frame, the key poses, and its events (`tell`, `hit`, `impact`, `active_end`, `step_l`/`step_r`, `end`). Event and clip
format: `vendor/sprite-forge/generate2dsprite/references/animation-planning.md` and `frames-and-clips.md`.

| Action | Frames | Timing (60 Hz ticks per frame) | Keys that must read |
|---|---|---|---|
| idle | 4-6 (pack: 15) | 8-15 (133-250 ms) | breath rises 1 px, never a pixel shimmer |
| walk | 8 (4 for tiny top-down) | 7 (~120 ms) | contact, down, passing, up; one foot always down |
| run | 6-8 | 4-5 (~66-83 ms) | flight frame, body leans, bigger bounce |
| player attack | 3-6 | strike on the first or second shown frame | strike, follow-through, recover with a small overshoot |
| enemy attack | 5-8 | tell to hit at least 28 ticks (467 ms) | readable wind-up silhouette, then strike |
| hurt | 2-4 | 3-5 | impact pose, recoil, recover |
| death | 6-10 | 4-8, last held | fall, settle, hold (oneshot-and-hold) |

Ranges are defaults to tune, with sources in [timing.md](references/timing.md). A pack's own sheet wins: when it ships a
fixed frame count per action, set the action's `fps` on its card or in the game, never resample the sheet.

## Sync frames to frame data

`gm-combat` sets startup, active and recovery in ticks. Map them onto the sheet, then check the numbers:

1. Find the sheet's contact frame (the widest reach) and put the `hit` event on it.
2. Contact time = frames before it x ticks per frame. If that exceeds the move's startup, start a player attack later
   in the sheet (skip wind-up frames) or raise its fps. Never add anticipation to a player attack: the hitbox should
   show at once (Pedro Medeiros, "Simple Attack Animation"). Enemy attacks keep their full tell.
3. Hold, do not redraw: a key pose shows 2-3x longer than a passing pose; hit-stop freezes the current frame at
   runtime (`gm-game-feel`). Two near-identical consecutive frames are an accidental hold: delete one.

## Principles, applied to pixels

- **Smear, not blur.** One frame of a solid, hard-edged arc (base plus highlight colour) along the weapon's path,
  between wind-up and strike. Never an anti-aliased or alpha blur; it muddies the grid.
- **Squash and stretch are drawn**, with the area kept roughly constant (squashed to 80 % height, about 125 % width). Never scale
  a pixel sprite non-uniformly or by a fraction at runtime: it makes mixels and breaks the no-stretch rule
  (`preferences/image-distortion.json`, `gm-ui-hud/references/image-distortion.md`). In the 3D-to-2D lane, deform
  the rig before rendering.
- **Arcs and follow-through:** hands, weapons and hair travel on arcs and trail 1-2 frames behind the body. Check with
  the onion row of `pixel_qa.py --onion`.
- **Limited animation:** fewer, stronger poses on holds beat smooth interpolation. 3D sources render stepped (no
  in-betweens between keys, about 12-15 fps of poses), as Guilty Gear Xrd and Dead Cells did.
- **Motion clips over hand tuning** in the 3D lane: pick another clip when a move reads wrong (`gm-sprite-forge`).

## Pixel standards

One pixel scale per view, integer zoom with nearest filtering, consistent light direction, clusters instead of
orphan pixels, hue-shifted ramps instead of pillow shading, and the game pack's own outline and alpha treatment.
Crisp shade bands and clear material lines are a standing creator preference (`preferences/pixel-finish.json`). The
full list with its checks: [pixel-standards.md](references/pixel-standards.md).

## Layers, sheets and export

- **Gear layers** (base bodies plus swappable armour and weapons): every layer shares the body's cell size, pivot,
  frame count, direction order and timing, so the game stacks them frame for frame (one `createSpriteActor` per layer
  in a fixed draw order; the adapters have no layered-sprite helper yet). A held weapon changes sides with the facing: check every direction row, not only S.
- **Pivot at the feet** for grounded actors; it never drifts between frames (`sheet_qc.py frames` reports drift).
- **Grid sheets** (rows of equal cells): no trim, padding or extrude, or the engine slices wrong. **Packed atlases**:
  1 px padding plus 1 px extrude with nearest filtering, no mipmaps.
- Export with `generate2dsprite/scripts/export_engine.py` (Aseprite JSON with per-frame durations and the anchor).

The pixel pack adapters' `createSpriteActor` (smallscaleint, limezu-modern) share `SpriteActor` from `@gm/sdk/phaser`. `sync` selects
position, action and facing; `update(ticks)` advances fixed-step frames. Pass one positive `durationsTicks` value per
frame in the adapter's action or role map to override its FPS-derived timing. Call `freeze(ms)` for hit-stop and
`advanceFreeze(deltaMs)` once per rendered frame so the pause expires in wall-clock time. One-shot actions stay on the
final frame. `layeredSprite(base, ...gear)` creates a Phaser container with the body first and equipment in draw order;
keep the base sprite's animation as the timing source and gear layers on the same progression.

Before shipping a new sheet, run `gm sprite check <sheet.png> --rows N --cols N`. Add `--palette <file>` when the art has
a declared palette. Inspect the generated review image and JSON reports; the command reports checks but does not replace
looking at the animation at game scale.

## Verify

Run the Sprite Forge tools with `gm py -- .claude/skills/vendor/sprite-forge/<skill>/scripts/<tool>.py`:

1. `sheet_qc.py spill --input <sheet> --rows R --cols C --output-dir qc/spill` on a raw generated sheet (art crossing
   cell lines, cut edges, specks), then `sheet_qc.py frames ... --cycle walk|run` (duplicates, leg alternation, drift).
2. `pixel_qa.py --input "<frames>/*.png" --detect-grid --onion --anchor X,Y --review qc/review.png --report qc/qa.json`
   (partial alpha, mixels, anchor, loop seam). Add `--once` for a oneshot, `--palette` and `--outline` when the
   game has them.
3. Clone lane: `score.py` against the original (`gm-sprite-forge`).
4. In the real game (`gm-verify`): `gm run`, `gm shot --sheet`, an MP4 at 1x and 4x nearest with every direction, on
   the game's ground, beside the pack sprite it must sit with. Look at it on a phone-sized frame before posting.
5. A round for the creator goes through `gm-design-review`; a clone round follows `gm-sprite-forge`'s review lane.

Report frames, timing, sources, which checks passed and which were skipped, and why.

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § Sprites and animation](../gm-core/references/external-resources.md#sprites-and-animation).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm assets search`, `gm assets sheet`, `gm py`, `gm run`, `gm shot`, `gm sprite check`, `gm sprite from-model`.
