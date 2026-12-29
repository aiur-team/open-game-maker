---
license: MIT
metadata:
  source: ndragun92/gamedev-craft@3657dd668099efae6ab61447f7cbbc8040020cee skills/gamedev-craft-character-animation/SKILL.md
  modified: "false"
name: gamedev-craft-character-animation
description: "Plan character art and rigging, prevent foot sliding, synchronize contact sounds or make an idle or action readable at gameplay scale."
---

# Make the pose carry the action

**New character.** Establish the silhouette, scale and defining gesture at the real camera distance. Use a consistent neutral reference with visible joints for a rigged model, or a registration point and key poses for sprites. Check pivots, deformation and equipment attachment in the hardest expected pose before producing variants. Follow the existing art pipeline.

**Existing character.** Capture a short loop at normal speed and inspect frame by frame. Mark contacts, lift-off, transitions and sound triggers. Compare feet or other planted points against a fixed point on the supporting surface. Separate animation drift from simulation or camera jitter.

## Match the motion

1. Identify whether the controller or animation owns displacement. Avoid applying both root motion and controller translation to the same step. For a cyclic in-place gait, a starting cadence in cycles per second is surface-relative speed divided by authored distance per full cycle.
2. On conveyors, moving platforms and rotating decks, subtract the support motion at the contact point. At low speed blend to a planted pose. At high speed switch gait before the motion looks unnaturally fast.
3. Align transition phases by the supporting limb. Trigger footsteps on accepted contacts, deduplicating blended clips and suppressing steps in the air or while sliding. For sprites use contact frames and a shared origin.
4. For a secondary state, try the smallest readable change first. A lowered head and closed eyes can communicate sleep. Add detail only if viewers still misread it. Cancel cleanly when input resumes.

## Verify

Inspect idle, acceleration, turns, stop, reversal, slope and interruption where applicable. Compare normal playback with a slow contact overlay. Return the motion owner, the worst observed drift or timing offset, and the states still needing art review.
