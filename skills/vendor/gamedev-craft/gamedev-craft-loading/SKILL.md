---
license: MIT
metadata:
  source: ndragun92/gamedev-craft@3657dd668099efae6ab61447f7cbbc8040020cee skills/gamedev-craft-loading/SKILL.md
  modified: "false"
name: gamedev-craft-loading
description: "Design or diagnose game startup, first-frame delays, loading indicators, deferred content and recovery from failed asset loads."
---

# Make startup observable and recoverable

Define three milestones on the target device. First visible response, first responsive control and first playable state can occur seconds apart.

**New build.** Draw the required dependency chain for the first safe action. Include input bindings, saves, collision and required content. Give the initial screen a tiny dependency set of its own. Defer optional areas, skins and cinematics until there is time to prepare them. Ensure the fastest route cannot outrun streaming.

**Existing build.** Capture cold and warm starts separately. Trace reads or downloads, decode, shader work, scene creation, save migration and waits. Record bytes and time separately. A smaller package may still block on constructing thousands of objects. Start with the longest dependency chain and compare one change at a time.

## Make the indicator tell the truth

- For known work, expose completed units with a stable denominator. If phases have different costs, use measured weights. For unknown work, show the current operation and an indeterminate indicator.
- Treat finalization as real work. Yield or split tasks when the platform permits so progress can paint. Declare readiness only when the promised control actually works.
- Distinguish progress from elapsed time. Reset a stall timer on useful work. Offer a bounded retry for recoverable failures, a fallback for optional content and a safe exit for required failures. Keep migrations atomic and ignore late completions from a previous attempt.

## Prove it

Exercise a cold launch, cached restart, delayed dependency, missing required file and retry while the original request is still in flight. Confirm one active scene and one set of input handlers. For offline titles use local fault injection in a disposable build. Report the slow phase, measured milestones, package differences and remaining unknowns.
