---
license: MIT
metadata:
  source: ndragun92/gamedev-craft@3657dd668099efae6ab61447f7cbbc8040020cee skills/gamedev-craft-playtesting/SKILL.md
  modified: "false"
name: gamedev-craft-playtesting
description: "Set up reproducible playtests, debug controls, safe feedback reports or area-level drop-off analysis for a game build."
---

# Turn a playtest observation into a reproducible case

**New game.** Pick a player question, a starting state and one observable success. Give a tester a goal without explaining the intended solution. Prepare a clean profile and a fast way to repeat that segment.

**Existing game.** Start with the narrowest known failure. Record build, device class, input scheme, mode, area, relevant settings and steps. Distinguish quitting, crashing, completing, going idle and returning later. Use the location to narrow the investigation. Confirm the cause independently.

## Build the minimum instrumentation

- Use local test saves, seeds or controlled scene entry only where needed. Reset temporary overrides when leaving the session. Keep debug inventories and outcomes separate from genuine progress, leaderboards and services.
- Gate development controls at build and authority boundaries. Verify the production artifact ignores development entry flags and test grants. Keep intentionally public seed sharing or accessibility settings intact.
- Offer an opt-in preview and copy action for concise notes. Include a bounded sequence of relevant state transitions, expected outcome and space for the tester's words. Exclude account IDs, chat, credentials, raw input streams and personal paths. Keep reports local unless the user has authorized collection.
- Where approved data exists, use a denominator of players who reached the area with a comparable observation window. Check alternate routes, retries and build differences. Treat censored sessions as unknown. Without data, use a short observed session and clearly state sample size.

## Recheck

Replay from a clean start and from the shortcut. If they differ, reproduce the missing history. Check reset twice, inspect the copied note and verify the release configuration. Return observations, competing explanations and the next change that could disprove one. Avoid reporting a fix based on a drop-off graph alone.
