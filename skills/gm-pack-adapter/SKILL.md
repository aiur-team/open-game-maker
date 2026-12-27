---
name: gm-pack-adapter
description: Load when changing a pack adapter, proposing a layer promotion, or ejecting shared pack code.
---

# Pack-adapter route

Decide the place yourself; it is not a question for the creator (core `AGENTS.md`, Where a new thing goes). Apply the first matching layer test:

1. A measurable pack fact belongs on an asset card, or in L2 data when the card schema has no field.
2. Code a second game on this set needs unchanged belongs in `@gm/pack-<set>` (L2), in the instance's shared repository.
3. Code a second set or dimension needs unchanged, with no set symbol left, belongs in `@gm/sdk` (L1), in core.
4. Everything else stays in the game's `src/features/` (L3).

Write a rule once in L3 before promoting it. A 300–800-token pattern card beats a shared helper when the game should
read and adapt the idea. In a PR, add `## Promote` with the observed second use, destination layer, and callers; write
`None` when there is no move.

## Adapter shape

Keep one package at `packages/pack-<set>/` of the instance's private shared repository, named `@gm/pack-<set>`; core
takes no new adapter. Fix a pack that core still has in `packages/pack-adapters/` in both places while a game pins core's. Public exports
come only from `src/index.ts`: verified convention data, canonical vocabulary, bindings over plain state, Tiled JSON map
loading, and a card-derived editor palette. Bindings may register with `defineFeature`; synthetic timing tests use
`FixedClock`.

## Add or change one

1. Try it in a game first: `gm shared link @gm/pack-<set> --from <checkout of the shared repository>`, again after each
   change, then `gm shared unlink`. Checks and publishing refuse in between.
2. Merge it in the shared repository with its tests and its set skill, `skills/gm-set-<set>/`; a set skill that core
   still has changes in core. `gm skills sync` installs only the chosen one.
3. Pin it: `gm games instance-pin --add` in the first game, naming every shared package it uses, `gm games instance-update` for games that have it. A new
   game takes it with `gm new <template> <game-slug> --set <set> --instance <owner/name>`.

## Checklist

- Export and type names are themeless; speeds, times, radii, and counts are required arguments, never filled defaults.
- Do not choose input actions, gameplay loops, entity roles, UI copy, levels, story, or difficulty.
- Test every binding with generated fixtures; never read pack bytes or `assets-local/`.
- Every convention records how and when it was verified; README lists what the adapter binds and leaves to the game.
- Run both scaffold checks and keep engine-specific imports inside the matching SDK wrapper.
- The set skill's export table (`gm-set-<set>`) names only what `src/index.ts` exports; update it in the same PR. On
  2026-12-02 all three set skills listed exports that did not exist (`kaykitConventions`, `snapToKitGrid`, ...).

## Eject only for a real divergence

When a game needs different gameplay behavior, copy adapter source into `src/pack/`, remove the dependency, and
treat the copy as L3. Keep the package unchanged; return to it when the shared contract can serve the game again.

## Other skills and tools
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm new`, `gm shared link`, `gm shared unlink`, `gm games instance-pin`, `gm games instance-update`.
