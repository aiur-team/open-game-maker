---
name: gm-play
description: Load when a play problem has a symptom but no clear cause yet - it feels wrong, unfair, boring, slow or confusing, players get stuck. Names the one skill to open. Skip it when the skill is already clear.
---

# What is wrong with the play?

Find the player's words, open that skill, close this page. It holds no rules.

| The player says | Open |
|---|---|
| hits feel weak, jump floaty, steering slippery, camera dizzy; a platformer | `gm-game-feel` |
| attacks unfair, boss too hard, enemies swarm | `gm-combat` |
| boring, grindy, too hard after a while, nothing to aim for, stuck, progress lost | `gm-progression` |
| a button does nothing, wrong layout, stick or D-pad, prompts, remapping | `gm-input` |
| can't find the way, a gap can't be jumped, empty or repetitive level | `gm-level-design` |
| can't read it, HUD in the way, health or damage not seen | `gm-ui-hud` |
| no sound, too loud, a hit or combo needs a sound | `gm-audio`; spoken lines: `gm-voiceover` |
| stutters, hangs on the first hit, things pass through walls | `gm-performance` |
| two players, a room, screens that disagree | `gm-multiplayer-ready`, before any random call |
| "let me change this myself" | `gm-tunables` |
| "is it any good?", and no single symptom | `gm-playtest` |

Two rows fit: start with the one the player notices first. A method of Phaser or three.js: the engine manual by its exact
file ([roles](../gm-core/references/roles.md#recommended-vendored-skills)).

## Other skills and tools

Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools).
