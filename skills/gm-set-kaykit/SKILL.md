---
name: gm-set-kaykit
description: Load when gm.lock.json names the kaykit set and the game uses its shared-rig 3D adapter.
---

# KayKit set route

Confirm `gm.lock.json` has `set: "kaykit"`. Use `gm assets search --set kaykit`, inspect rig and kit facts with
`gm assets info`, compare candidates with `gm assets sheet`, and fetch focused guidance with
`gm docs pattern <topic>`.
Pack doc (measured style, gotchas, learnings; read first, add to it): Open-Games `docs/packs/kaykit.md`.

Characters are the KayKit rigged models (`createRiggedCharacter`), never capsule or box figures. If no KayKit card loads,
stop and raise it (gm-core, "A pack you cannot reach is a blocker").

## Adapter exports

| Export | Use |
|---|---|
| `conventions`, `vocabulary`, `canonicalClip`, `clipLoops` | verified rig, forward-axis, scale, loop and grid facts; role to clip |
| `createRiggedCharacter` | shared-rig mesh and clip-library binding with cross-fade |
| `createKitPlacer` | `snap` to the card's `grid_m` in 90° steps, footprint, collider suggestion |
| `kitPiece` | one card's mesh from a packed kit file |
| `parseKitMap` / `writeKitMap` | the Tiled JSON subset kits are authored in |
| `scatterKit` | natural dressing: seeded clusters, denser at boundaries, off avoided cells, facings varied |
| `kitPalette` | card-derived editor prefabs |

Use one scale convention for the whole game. Confirm rig ids before clip reuse; a similar joint list is not proof.
Loop locomotion and idle clips, but hold a named terminal pose after a one-shot when the vocabulary provides one.
Contact frames are verified data, never guessed from duration. Kit pieces snap by the card's `grid_m` fact.

For three.js details, under `.claude/skills/`: loading the GLBs and clips
`vendor/gamedev/threejs-gltf-loading/SKILL.md`, playing and blending clips `vendor/threejs/threejs-animation/SKILL.md`,
lighting the kit `vendor/threejs/threejs-lighting/SKILL.md`, and its materials
`vendor/threejs/threejs-materials/SKILL.md`.

## Cards

| Need | Topic |
|---|---|
| shared-rig animation | `clip-retarget` |
| modular placement | `kit-snap` |
| timed interactions | `contact-frame` |

The game still chooses roles, actions, movement, interaction results, camera, difficulty, UI, and story.

## Other skills and tools
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm assets info`, `gm assets search`, `gm assets sheet`, `gm docs pattern`.
