---
license: MIT
metadata:
  source: ndragun92/gamedev-craft@3657dd668099efae6ab61447f7cbbc8040020cee skills/gamedev-craft-controls/SKILL.md
  modified: "false"
name: gamedev-craft-controls
description: "Design or repair game input mappings, contextual actions, remapping, focus changes and conflicts with device or platform shortcuts."
---

# Follow intent from input to outcome

**Starting fresh.** List actions by context, including cancel, pause, recovery and alternatives to simultaneous inputs. Define press, hold, release, repeat and toggle behavior where these differ. Use the project's action map so prompts, remapping and gameplay agree.

**Existing game.** Record a failing sequence with device, active context, focus, raw event, mapped action, consumption, simulation tick, eligibility and outcome. Check whether the platform intercepted it before changing movement code.

## Resolve the conflict

1. If input never arrives, reproduce on supported hardware or runtimes. Offer another binding, a visible control or a toggle where the host reserves a shortcut. Keep operating-system escape paths intact.
2. If the event reaches the wrong place, give the active menu or gameplay state explicit ownership. Consume one confirmation once. Clear stuck holds on focus loss and handle reconnect without replaying old presses.
3. If an eligible action loses to an incidental direction, define priority at the relevant boundary. A wall jump can take its initial direction from the contact normal while allowing steering afterward. Preserve intentional advanced moves.
4. If timing is the problem, measure when input arrives relative to eligibility. Buffer only the intended action for a bounded interval, consume it once and clear it on incompatible state changes. Use turn or beat boundaries where appropriate.

## Acceptance

Replay a tap, hold, release, overlapping action and rapid context switch. Include a remapped binding, focus loss while held, and the actual target platform. For browsers try fullscreen exit and native context-menu shortcuts in supported browsers. Report the failing stage, the precedence rule and any device you could not test.
