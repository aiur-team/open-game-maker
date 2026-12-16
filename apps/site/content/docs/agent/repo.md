---
title: Game repo and SDK
summary: Where a game's files live and the SDK it builds on.
section: Build a game
order: 7
kicker: Guide
---
## Instance repository

One repository holds every game an instance makes:

- `games/<slug>/`: one game per directory. Add one with `gm new <game-2d|game-3d> <slug>`.
- `packages/<name>/`: packages shared by this instance's games.
- `games/<slug>/docs/decisions.json` and `docs/<slug>/decisions.json`: the game-local and instance-root parts of the decision inventory. Readers combine both, preferring game-local entries when IDs match.

Game-specific features stay in the game's directory. Games commit `assets.lock.json` references, never asset files.
An external game keeps its source and build in its own repository; the adapter does not move its upstream files into
`games/<slug>/`. See `docs/reference/external-game-adapter.md` in the OGM repository for the adapter contract.

## A new 2D game

Generated from `templates/game-2d`:

{{game-2d}}

The simulation in `src/state.ts` is plain deterministic data; scenes only draw it, and the SDK clock owns every update.

## SDK

{{sdk}}

Games that declare `deterministic: true` in their manifest must use `host.rng` for game randomness. Its `next()`, `int(n)` and `seed()` methods use the session seed, which `gm replay` restores before applying the recorded inputs. Do not declare determinism when game logic also reads `Math.random()` or another unseeded random source.

## Editor panels and host controls

Games declare the editor panels and controls they support; the editor shows the available panels alongside the running game. External games without editor controls keep the playable preview and agent conversation without a fabricated editing palette. Controls can apply changes live, revert them or save them as defaults. The host owns the game menu and on-screen input overlay; game manifests declare actions and their presentation. Supported controls include icon buttons, middle positions and count badges.

Games can keep a touch button visible when its action is unavailable. For example, `host.controls?.set({ layout: 'gameplay', badges: { healthPotion: 2 }, disabled: { healthPotion: true } })` shows the stocked potion count while greying the button and ignoring taps. Each call replaces the count and disabled maps. A count of zero also disables touch. The game still checks availability for keyboard and gamepad input.

## App UI library

App screens use `apps/web/src/components/glass` and the shared tokens. The catalogue at `/admin/ui` is available to admins and maintainers; it shows components, imports and variants. Add missing variants to the library and catalogue instead of styling screen-specific controls. `node apps/web/tools/ui-lint.mjs` checks new app, site and host overlay UI against the library rules.

## Game UI library

A game can declare its gallery, component source paths and component names in `games/<slug>/design/ui-library.json` (or `design/ui-library.json` in a standalone game). `gm context` shows the declaration to UI, design and visual workers. For a `role:ui` ticket that changes game code, `gm work pr-check` checks each changed game with a declared library: the PR must touch the gallery or a library file, or use a declared source or component in its changed lines. It rejects newly added raw hex colours in game code and declared library sources, including CSS, HTML and SVG. Declare new CSS colour tokens as custom properties in the library, or put them in a declared token or palette module. Legacy colours are not checked.

For a UI ticket changing game code, assets or design files, add `## UI review` to the PR with an `Impeccable:` line summarizing the critique. If the ticket claims an approved design, include `Design:` pointing to its committed approved export. The check reports games without a library as unchecked for library reuse and colours, while still requiring review evidence. It recognizes relative imports, calls to imported components and declared component class names in changed lines; aliases, generated markup and other usage need human review.

## Gates

`gm check`, `gm test` and `gm run` are the definition of done. `gm shot` captures evidence; `gm perf` checks frame and resource budgets.
