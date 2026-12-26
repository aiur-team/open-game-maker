---
name: gm-editor-tuning
description: Load for gameplay tunables, editor panels, or arena placement and playtests.
---

# Editor tuning

## Keep gameplay values game-owned

Put every gameplay constant in `src/tunables.ts` as exported data. Gameplay code reads that data instead of repeating
numeric literals. Pick initial values from the agreed scope; do not copy a pattern card's example values.

Declare each editable value as a `ControlDecl` in `GameModule.controls`; the build emits that list as
`manifest.controls`. Give it a stable dotted id, plain label, correct scope, design-document path, default, and a
widget whose kind matches the value. Take slider/count ranges and steps from the pattern card that introduced the
knob; use `gm docs pattern` to recover that card rather than inventing a wider range. The editor can empty a music or SFX slot: accept that value and play nothing (`packages/sdk/README.md`, "Editor asset slots").

Adapters consume those game-owned values and `manifest.controls` as inputs when needed. Adapters never declare
controls, own ranges, choose defaults, or hide a gameplay constant inside set-specific code.

## Curate the developer panel

For each gameplay or visual change, update the game's declared controls and `manifest.editorPanels` so the creator can
adjust the important values while playing. Put each control ID in the relevant declared panel, group related controls,
give prefab instance-count controls a `prefab` so they remain available when empty,
and declare transient test actions with stable IDs and labels in that panel's `actions`. Implement the matching
`GameInstance.editorAction` hook; actions must not write to the design document. Expose only picks the game supports,
including camera controls only when the game actually supports them. Retire stale controls and actions as features
change; do not keep adding obsolete knobs. Test declared actions and live controls in the game.

For positional combat testing, declare `arena.enemies` on the `arena` panel: each enemy has a stable `id`, label, and optional JSON-compatible game-owned `data`.
Implement `GameInstance.screenToWorld` to project a normalized frame point (or return `null`), and `GameInstance.editorArena` to receive the complete layout of IDs, enemies, world positions, and opaque data; validate that data in the game.
Implement `GameInstance.worldToScreen` for those IDs too (0..1 of the frame, `null` out of view), so the editor can select, move and delete what is placed. A placement from the asset catalogue carries its `asset` ID, and `enemy` is then the subcategory it came from. To let the creator turn things, list `rotateYaw` for their `enemy` in the manifest's `gizmos` and apply each placement's `rotationY`, in degrees.
Show the layout on `edit`, start combat from it on `play`, restore it on `reset`, and clean up on `close`. The host retains the authored layout and restores the pre-arena serialized game state on close; when present, `canSaveNow` must allow a safe snapshot before entry. The hook is synchronous: preload assets and finish each update before returning.
To have the game draw a thing while the creator drags it over the arena or the level, implement
`GameInstance.drawHeld(thing)`; that is the whole declaration. Draw `thing.prefab` (or `thing.asset`) at
`thing.position` with the game's own camera, light and idle clip, marked for `over` and `refused`, and remove it on
`dropped` and `cancelled`. Return true only once it is drawn: on false (no model loaded, no floor) the editor shows its
own picture. It is a picture only, never an entity: keep it out of rules, collision, `serialize()` and the design.
It needs `screenToWorld` (and `editor.project` on the level), is called up to once a frame, and must be cheap: load
models ahead and reuse one instance.
Where the creator picks a fight instead of placing one, declare a `test` chip in `manifest.editorCategories`: `items` are the enemies or bosses, `fields` their stats, "How many" included. Test then sends `editorArena` one entry with phase `play` and no `edit` before it: `enemy` is the item's `id`, `data` is its own `data` with the stats over it, and `position` is always the origin, so choose the spawn point and keep to the limits in the game. A card shows its item's `asset`, or for a file the game made itself what that was made from. Where code changes the look (a recolour, a weapon, a size), give each item a `thumbnail` as well: a picture without a background, rendered from the game's own scene and shipped under `media/`. Otherwise its cards all look the same.
Test the hook, projection, reset, and input handoff. Holding Back/Select and Start/Menu together for one second resets a playtest; individual gamepad actions continue to reach the game.
Arena playtests run outside multiplayer rooms; attaching a room closes the arena before the room state is applied.

What to expose (Kevin 2026-11-04, spec v0.4):
- Each system decides what it exposes, so the panel stays one cohesive, game-specific surface: thoughtfully
  comprehensive, neither a few trivial knobs nor every internal variable.
- Think dev console: spawn and clear enemies, switch camera, shaders and lighting live, sliders and toggles tuned while
  playing, then saved.
- Placing, moving, adding, removing and configuring elements works directly by touch and controller, not mouse drag only.
- Overrides are keyed by stable control and object ids; after a new build, ask about an out-of-range saved value
  instead of clamping it silently.
- Never build an agent that operates existing editor controls from natural language: voice and chat scope new features,
  manual edits stay manual (spec v0.4).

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
