# Platformer build route

Load when the scope names a platformer, side-scroller, jump-and-run, or jump tuning. The scope still owns every
mechanic, role, theme and name; this page supplies implementation patterns only. Feel notes ("floaty", "slippery") are
translated in [SKILL.md](../SKILL.md); fighting is `gm-combat`.

## Core loop

1. Read the scope's feel words and listed mechanics. Do not inherit mechanics from a card.
2. Fetch only the needed cards with `gm docs pattern <topic>`.
3. Pick values from each card's ranges and export them from `src/tunables.ts`; never copy a filled example value.
   Express movement knobs in tiles and seconds, with gentle and expert presets; recheck that every jump is still
   reachable when a knob moves (spec v0.4, a candidate technique; the sums are in `gm-level-design`
   [jump reach](../../gm-level-design/references/jump-reach.md)).
4. Build a themeless grey-box from the 2D template before selecting presentation assets.
5. Run `gm run --rig side --viewport both`, inspect both viewports, then post the evidence with `gm chat post`.

## Cards

| Brief need | Card |
|---|---|
| forgiving jump timing, variable jump height | `jump-buffer-coyote` |
| run start, stop, turn and air control | `run-accel-turn` |
| stable side-view framing | `deadzone-camera` |
| jump-through surfaces | `one-way-platforms` |
| proportional impact response | `hit-feedback-tiers` |

The numbers by feel word and Celeste's constants are in [controls feel](controls-feel.md).

## The arc

- Choose height `h` and time to the top `t`; gravity is `2h / t²` and the launch speed `2h / t`, upwards. Never tune
  gravity and launch speed as two free numbers.
- **The step makes a jump lower than the sum.** Adding a whole step of gravity before the move loses about
  `launch speed × step / 2` of height: a 56 px jump with 0.35 s to the top comes out 2.7 px short at 60 steps a second
  and 5.3 px at 30. Add half of the step's gravity before the move and half after it, and the arc is the same at every
  step rate. Arcade adds the whole step, so measure the height in the game and correct the launch speed.

## Corner correction

When the hero rises and its head is blocked, try the same height 1, 2, 3 then 4 px to the left and to the right. Move
to the first free place and keep both speeds. Only while rising: on the way down the same rule pushes the hero off a
ledge it had reached.

## Moving platforms

- Move the platform first, then the riders, in the same step.
- Phaser Arcade already carries a rider sideways: the platform is a dynamic body, immovable, moved by its velocity, and
  `body.friction.x` (1 at the start) is the share the rider gets. Adding the platform's movement again doubles it.
- Leaving the platform by a jump keeps its speed only if the game adds it. Cap what it adds, so a fast lift can't throw
  the hero out of the level.

## Dropping through

A one-way surface lets the hero through for 0.1-0.2 s after down and jump. Switch off that one contact in the collision
callback, not the body's whole collision, or the hero falls through the floor below too. The card has the numbers.

## Pitfalls

- Clamp the fall speed so the hero can't pass through a surface (`gm-performance`
  [physics](../../gm-performance/references/physics.md)).
- Keep one-way re-entry disabled for the chosen drop window; do not immediately catch the Player again.
- Smooth and bound the camera; snapping on each jump is a verification failure.
- Derive each move's duration from its path and feel target, never from a fixed content slot.
- Keep role names (`Player`, `Hazard`, `Pickup`) until the scope supplies presentation names.

Engine detail: `gm-phaser/references/physics-arcade.md`, `gm-phaser/references/tilemaps.md`, `gm-phaser/references/cameras.md`.

Source: the arc, corner and platform sections use ideas from `platformer` in
gamedev-skills/awesome-gamedev-agent-skills@184b72be (Apache-2.0, Copyright 2026 Abhishek Barali; licence and list of
changes in `vendor/gamedev/`), rewritten.
