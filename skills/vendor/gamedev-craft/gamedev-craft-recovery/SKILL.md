---
license: MIT
metadata:
  source: ndragun92/gamedev-craft@3657dd668099efae6ab61447f7cbbc8040020cee skills/gamedev-craft-recovery/SKILL.md
  modified: "false"
name: gamedev-craft-recovery
description: "Design checkpoints, retries, fail-forward outcomes and cutscene escape paths. Use when players lose too much progress or a scripted sequence can leave them stuck."
---

# Recover from failure without losing the point

**New sequence.** Decide what failure should teach or cost. Choose among a local retry, a deliberate run reset, an alternate story outcome or a rescue. In a game about permanent loss, preserve that promise. In a scene about trust, a companion catching the player can be the payoff.

**Existing sequence.** Reproduce the failure from a clean checkpoint. Time the path from losing control to the next meaningful decision. Separate loading, repeated dialogue, safe travel and actual challenge. Identify the last known valid state and who owns restoration.

## Model the exits

1. List persistent facts, temporary state and resources that must reset together. Capture a safe pose or board state with the correct keys, collision, camera and objective. Avoid saving during forced movement or unavoidable damage.
2. For each scripted wait, identify its completion signal, cancellation and fallback. Apply a bounded wait to dependencies that can fail. Respect deliberate pauses, player choices and accessibility timing. Use the appropriate clock.
3. Route normal completion, skip, timeout and disconnect through an explicit outcome. Guard grants by durable event identity. Stop stale callbacks, release camera and input ownership and restore the correct music and HUD. A fallback may retry or return to safety rather than awarding success.
4. In shared play, have the authority resolve the outcome once and let late clients consume that result.

## Try to break it

Skip before, during and after a state change. Drop the signal, deliver it twice and reload at the nearest save. Try repeated failure and a second participant where supported. Verify valid control, progress, reward count and a playable next action. Return an exit table, measured retry cost if available and any unverified paths.
