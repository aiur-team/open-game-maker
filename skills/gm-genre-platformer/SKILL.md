---
name: gm-genre-platformer
description: Load for a platformer, side-scroller, jump-and-run, or a request to tune platformer feel.
---

# Platformer build route

Load when `gm scope` names a platformer, side-scroller, jump-and-run, or jump-feel tuning. The scope still owns every
mechanic, role, theme, and name; this skill supplies implementation patterns only. Feel notes ("floaty", "slippery",
"hits feel weak") are translated and verified per `gm-game-feel`; fighting is `gm-combat`.

## Core loop

1. Read the scope's feel words and listed mechanics. Do not inherit mechanics from a card.
2. Fetch only the needed cards with `gm docs pattern <topic>`.
3. Pick values from each card's ranges and export them from `src/tunables.ts`; never copy a filled example value.
   Express movement knobs in tiles and seconds, with gentle and expert presets; recheck that every jump is still
   reachable when a knob moves (spec v0.4, a candidate technique).
4. Build a themeless grey-box from the 2D template before selecting presentation assets.
5. Run `gm run --rig side --viewport both`, inspect both viewports, then post the evidence with `gm chat post`.

## Card index

| Brief need | Card |
|---|---|
| forgiving jump timing, variable jump height | `jump-buffer-coyote` |
| run start, stop, turn and air control | `run-accel-turn` |
| stable side-view framing | `deadzone-camera` |
| jump-through surfaces | `one-way-platforms` |
| proportional impact response | `hit-feedback-tiers` (in `gm-game-feel`) |

## References to open only when needed

- Numbers by feel word and Celeste's constants: `gm-game-feel` `references/controls-feel.md`.
- Jump math, apex hang and corner correction: `vendor/gamedev/platformer` and its `references/feel-tuning.md`.
- General feel tuning: `vendor/gamedev/physics-tuning` and `vendor/gamedev/game-feel`.
- Arcade bodies: `gm-phaser/references/physics-arcade.md`.
- Level collision: `gm-phaser/references/tilemaps.md`.
- Follow and bounds: `gm-phaser/references/cameras.md`.

## Pitfalls

- Clamp high fall speed or use the engine's collision seam so the Player cannot tunnel through a surface.
- Keep one-way re-entry disabled for the chosen drop window; do not immediately catch the Player again.
- Smooth and bound the camera; snapping on each jump is a verification failure.
- Derive each move's duration from its path and feel target, never from a fixed content slot.
- Keep role names (`Player`, `Hazard`, `Pickup`) until the scope supplies presentation names.

## Other skills and tools
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm chat post`, `gm docs pattern`, `gm run`, `gm scope`.
