---
license: MIT
metadata:
  source: ndragun92/gamedev-craft@3657dd668099efae6ab61447f7cbbc8040020cee skills/gamedev-craft-encounters/SKILL.md
  modified: "false"
name: gamedev-craft-encounters
description: "Design or rebalance enemy packs, bosses and timed hazards when attacks feel unfair, encounters end before enemies act or patterns force long waits."
---

# Balance the opportunity to respond

**New encounter.** Write the intended read, decision, action and consequence. Introduce an unfamiliar rule in a safe situation or a recoverable opening. Combine known demands only after the player has a chance to recognize each. For turn-based play, express openings in legal actions and resource costs.

**Existing encounter.** Review an actual loss and an unexpectedly easy win at the normal camera and difficulty. Mark the first perceivable cue, target lock, earliest harm, last harm, recovery and next legal response. Include camera occlusion, input delay, travel and forced animation time.

## Diagnose the lost decision

- **Unreadable attack.** Align warning geometry and timing with the real damage volume. If the source goes offscreen or underground, keep a directional or positional cue until the danger has passed. Cancel obsolete warnings on interruption.
- **Unreachable opening.** Compute the ready time after required evasion and approach. Compare the earliest valid hit including wind-up with the closing instant. An opening from 2.0 to 2.8 seconds gives no opportunity if the first hit lands at 2.9. Account for overlap between movement and wind-up.
- **Idle waiting.** Measure the longest gap with no useful choice. Allow preparation, positioning or an alternate route if the wait adds no meaningful tension.
- **Packs die before acting.** Compare first-action time against time to defeat across weak, typical and strong builds. Try spacing, cover or staggered arrivals before scaling durability. Preserve deliberate power moments.

## Check the change

Change one variable and replay equivalent encounters with different approaches. Check boundary hits, cancelled attacks, overlapping hazards and consecutive phases. Separate simulation outcomes from human readability. Return the timeline, the trade-off and a concrete regression case for the strongest and weakest viable approaches.
