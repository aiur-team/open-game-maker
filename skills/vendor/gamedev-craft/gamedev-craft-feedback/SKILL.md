---
license: MIT
metadata:
  source: ndragun92/gamedev-craft@3657dd668099efae6ab61447f7cbbc8040020cee skills/gamedev-craft-feedback/SKILL.md
  modified: "false"
name: gamedev-craft-feedback
description: "Design game hit feedback, low-resource warnings, attention cues and reduced-effects behavior. Use for late alarms, flicker, sensory overload or unclear consequences."
---

# Make feedback match state

**New system.** Identify the authoritative event, the earliest useful response and what must remain readable after the effect ends. Assign persistent state to a readable marker and transient feedback to a change. Reserve distinct shapes, text or patterns for meanings that players must distinguish without color or sound.

**Existing system.** Replay a real damage or resource trace. Record state before and after each event, presentation time and the next possible player action. If an alarm first appears on the fatal hit, estimate incoming loss over a realistic reaction window. Segment by encounter, defenses and difficulty. A one-shot hazard may need an advance warning instead.

## Stabilize the signal

- For a resource that falls toward danger, enter at or below a chosen threshold and exit at or above a higher recovery threshold. Inside the band retain the previous state. Define behavior on initial load, maximum changes, death and respawn.
- Example only. With entry at 20 and exit at 25, values 26, 20, 22, 19, 25 yield off, on, on, on, off. Play the alarm once on entry. Choose the band from observed fluctuations and opportunities to act.
- Align impact sound, pose, marker and optional haptic response with confirmed events. Coalesce simultaneous hits without hiding the total cost. Prevent duplicate presentation on replay or reconciliation.
- Share timing for related attention marks where useful. Limit their combined area and intensity. Provide a steady, motion-free path that conveys equivalent information. Avoid flashing as the sole channel.

## Test composition

Capture the busiest overlap with all layers visible. Check repeated threshold crossings, muted audio, low contrast backgrounds, paused state, reduced motion and a color-independent read. For flash review, assess the composed output over sliding time windows under applicable platform guidance. For web games consult [WCAG 2.2 on flashes](https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html). A per-effect count alone cannot establish compliance.

Return the state trace, missed and repeated warnings, and any checks requiring hardware or specialist review.
