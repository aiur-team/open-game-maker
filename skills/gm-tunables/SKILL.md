---
name: gm-tunables
description: Load for gameplay tunables, editor categories, or arena placement and playtests.
---

# Tunables and the editor

## Keep gameplay values game-owned

Put every gameplay constant in `src/tunables.ts` as exported data. Gameplay code reads that data instead of repeating
numeric literals. Pick initial values from the agreed scope; do not copy a pattern card's example values.

Declare each editable value as a `ControlDecl` in `GameModule.controls`; the build emits that list as
`manifest.controls`. Give it a stable dotted id, plain label, correct scope, design-document path, default, and a
widget whose kind matches the value. Take slider/count ranges and steps from the pattern card that introduced the
knob; use `gm docs pattern` to recover that card rather than inventing a wider range. The editor can empty a music or SFX slot: accept that value and play nothing (`packages/sdk/README.md`, "Editor asset slots"). For figures the SDK can recolour in a three.js or Phaser game, declare `look.things` (same README, "Colours of figures"); leave out figures whose colour is a rule, such as pieces that clear by colour.

Adapters consume those game-owned values and `manifest.controls` as inputs when needed. Adapters never declare
controls, own ranges, choose defaults, or hide a gameplay constant inside set-specific code.

## Declare the editor

What the creator can edit is `manifest.editorCategories`, and the host draws it: [editor categories](references/editor-categories.md)
says which chip fits which wish, what each needs from the game and how the arena works. A new 2D or 3D game has Level,
Arena, Feel and Sound; extend those. With each gameplay or visual change, add its controls to a chip and retire stale
ones. Give prefab instance-count controls a `prefab`, so they remain available when empty. Actions
(`GameInstance.editorAction`) must not write to the design document.

For fights, `GameInstance.editorArena` gets the whole layout with JSON-compatible `data`, which the game validates;
`GameInstance.screenToWorld` and `GameInstance.worldToScreen` tie it to the picture (0..1 of the frame, `null` out of view).
To have the game draw the thing the creator drags over it: [held thing](references/held-thing.md),
and the ring under a selected one: [rings](references/rings.md). To let the editor's Hand move the game's own camera,
implement `GameInstance.setView(view)` with `viewThree` or `createPhaserView` of `@gm/sdk/camera`. Test the hooks,
reset and input handoff. Holding Back/Select and Start/Menu together for one second resets a playtest. Playtests run
outside rooms: attaching one closes the arena first.

What to expose (Kevin 2026-11-04, spec v0.4):
- Each system decides what it exposes, so the panel stays one cohesive, game-specific surface: thoughtfully
  comprehensive, neither a few trivial knobs nor every internal variable.
- Think dev console: spawn and clear enemies, switch camera, shaders and lighting live, sliders and toggles tuned while
  playing, then saved.
- Placing, moving, adding, removing and configuring elements works directly by touch and controller, not mouse drag only.
- Overrides are keyed by stable control and object ids; after a new build, ask about an out-of-range saved value
  instead of clamping it silently.
- The editor chat may change what the game declares, with the person's own controls and Undo (spec v0.4): give a stable
  id, a plain label and a true range, and `look.things` for figures. The rest becomes a ticket. Build no second way in.

## Apply editor changes

`GameInstance.applyDesign` gets the complete next design and patches. Read changed tunables from `next`; replace the
runtime's design and update active systems. Never reread imported defaults. Use patches only to choose runtime work.
For opt-in `GameInstance.liveEdit`, see `packages/sdk/README.md`.

Return `'live'` after values that can update the active scene are applied. Return `'restart-scene'` only for structural
changes that require rebuilding scene topology, physics, or placement state. A numeric change is not structural just
because it was previously a constant. Keep the result deterministic for the same `next` document and patches.

Test one live control and one genuinely structural control. Assert both the visible/runtime value and the exact
result string so an editor change cannot appear accepted while the game keeps stale data.

## Tune from outcomes

Use [Tune by outcome](references/tune-by-outcome.md); gm-game-feel and gm-combat translate creator feel notes into
these rows and own the cards behind the knobs. Name the observed problem, change one knob within its card range,
run the same scenario, and keep or revert the change before touching another knob. Tune interactions only after the
single-knob result is understood.

Run `gm check`, `gm test`, and `gm run` after settling the values. Record what improved, the evidence used, and any
remaining tradeoff instead of calling a number "better" without an observable outcome.

## Keep debug UI out of the game

Never ship lil-gui, a tuning overlay, or a debug panel in production. The editor controls are the product surface.
Temporary test-only controls may use the existing draft/test hooks, must be unreachable in published builds, and must
not become a second source of defaults.

## Other skills and tools
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm check`, `gm docs pattern`, `gm run`, `gm test`.
