# LV9 — Touch text entry for Emscripten games

**Kind:** implementation · **Complexity:** 2 · **Estimate:** 1.5 agent-days · **Lane:** love
**Depends on:** LV7 · **Serializes with:** none · **Gates:** none · **Tracker:** held (`hold:kevin-review`)

[Pack index](../README.md) · [Plan](../plan.md) · [Requirements](../requirements.md) · [Build order](../build-order.md)

## Outcome

When a game asks for text input on a touch device, the shim shows an in-frame text field that opens the soft keyboard and feeds text, Enter and Backspace into the engine.

## Scope

Add `packages/sdk/src/shim-core/web/text-input.ts`: a positioned `<input>` overlay with `request(rect)`/`release()`, emitting text and key events through LV5 `keys.ts`. The prebuilt profile listens to LV7's `setTextInput` message. Check whether Loki's initials form (`games/house-of-loki/src/initials-form.ts`) can use it; note it on #2699.

## Non-goals

No host-shell keyboard.

## Reuse target

LV5 `keys.ts`; Loki's initials form as reference.

## Acceptance

- [ ] In a touch Chromium context, typing "Probe" + Enter reaches the game
- [ ] The overlay never appears with a physical keyboard

## Test scenarios

| Scenario | Input | Expected |
|---|---|---|
| Touch typing | touch context, request, type "Probe" + Enter | engine receives text and `return` |

## Before building

Evidence was read at OGM main `aeb5922e9` and reviewed adversarially; refresh paths at pickup. A per-ticket deep dive
(`research-spike` step 3) writes `docs/research/LV9.md` before implementation is released.
