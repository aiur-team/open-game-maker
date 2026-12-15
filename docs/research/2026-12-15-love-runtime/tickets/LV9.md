# LV9 — Touch text entry for Emscripten games

**Kind:** implementation · **Complexity:** 2 · **Estimate:** 1.5 agent-days · **Lane:** love
**Depends on:** LV6 · **Serializes with:** none · **Gates:** none · **Tracker:** held (`hold:kevin-review`)

[Pack index](../README.md) · [Plan](../plan.md) · [Requirements](../requirements.md) · [Build order](../build-order.md)

## Outcome

When a game asks for text input on a touch device, the shim shows an in-frame text field that opens the soft keyboard and feeds text and Enter/Backspace into the engine; it closes when the game stops asking.

## Scope

Add `shim-core/web/text-input.ts`: a positioned `<input>` overlay driven by a `request(rect)`/`release()` API, emitting `textinput` and key events through the LV5 key helper. The prebuilt profile listens to the LÖVE boot layer's `setTextInput` message (LV7). Check whether Loki's initials form (`games/house-of-loki/src/initials-form.ts`) can use the same helper and note it on #2699.

## Non-goals

No host-shell keyboard UI.

## Reuse target

LV5 `keys.ts`; Loki's initials form as a design reference.

## Acceptance

- [ ] On a touch Chromium context, typing "Probe" reaches the game's text callback
- [ ] The overlay never appears on desktop keyboards

## Test scenarios

| Scenario | Input | Expected |
|---|---|---|
| Touch typing | touch context, request rect, type "Probe" + Enter | engine receives text and `return` |

## Before building

Evidence was read at OGM main `aeb5922e9`; refresh paths at pickup. A per-ticket deep dive (`research-spike` step 3)
writes `docs/research/LV9.md` before implementation is released.
