# LV9 — Touch text entry for Emscripten games: research

## Outcome

A staged LÖVE game can request native keyboard input in a touch frame. Typed text, Return and Backspace reach the engine, while the game's existing field remains the sole visible field. Desktop frames do not mount a keyboard-summoning input.

## Design

Refreshed against main `767d69f603339baac860752c7a4b5552313b7121` on 2026-12-21. LV5 (#3172), LV6 (#3186) and LV7 (#3196) are present. The LÖVE preset forwards `ogm-text` enable and rectangle requests but has no text return path. The host controller keyboard from #2787 returns completed strings, while this runtime requires streaming text and key edges.

Use the existing private Emscripten keyboard target. The pinned glue registers SDL's keypress callback and copies the character code into its native event struct. Dispatch text through that callback, and Return and Backspace through the shared key-edge dispatcher. Preserve SDL text-input activation in the Lua guard and the validated host request notification. Keep the input inside the game frame, scoped to a request and the runtime lifecycle.

The active `single-text-field` and `keyboard-never-covers` preferences require a low, visually hidden focusable input with autofill disabled when the game already draws text. The host viewport observer supplies resized geometry to the prebuilt canvas. Coarse pointer is the existing touch-only convention in host and mGBA; browsers cannot reliably enumerate attached hardware keyboards. Preserve the physical input isolation of the existing runtime.

Loki's initials form validates and submits three letters to a ROM-specific selector that uses timed D-pad and A/B pulses and awaits acknowledgements. The hidden native input lifecycle may be reused in a future form adaptation, but SDL character and key events cannot replace that selector protocol. #2699 is closed, and Loki's downstream move remains separate.

## Interfaces

- Consumes `ExternalTextInputRequest` (`packages/contracts/src/external-game.ts`), LV7 validated request parsing, and the LV5 private keyboard target.
- Provides `createTextInput` in `packages/sdk/src/shim-core/web/text-input.ts`, text/key taps in `keys.ts`, and a prebuilt runtime request subscription for the LÖVE preset.

## Implementation units

1. Add the native input helper and shared key text/tap delivery; verify request, release, pause, disposal and input editing with focused SDK tests.
2. Pass the validated request from `love/messages.ts` into the prebuilt session through the existing adapter boot path; preserve host notifications and cleanup. Retain native text activation in `love/ogm-boot/guards.lua`.
3. Extend the real pinned-LÖVE browser fixture with text and key observations. Update `docs/reference/shim-love.md` and note the Loki assessment on #2699.

## Test scenarios

| Scenario | Input | Expected |
|---|---|---|
| Touch typing | Request, type `Probe`, Backspace, Enter | Real Lua callbacks receive text, `backspace` and `return` |
| Desktop | Request in desktop Chromium | No keyboard input element; normal host synthetic gameplay input still works |
| Lifecycle | Disable request, pause or dispose | Input is blurred and removed; no further input is delivered while inactive |
| Editing | Paste, composition and key deletion | Committed text and control events arrive once |

## Data and assets

Use the existing hash-pinned LÖVE runtime (`love.js` / `love.wasm`) and generated CC0 fixture. No new dependency or upstream game asset is needed.

## Evidence to produce

Focused SDK tests, real sandboxed Chromium fixture (touch and desktop), repo CI gates, and a real-game SDK smoke when accessible. A physical phone check with native keyboard and accessory bars should confirm prompt visibility and keyboard opening when the request follows the in-game gesture.

## Risks

Touch emulation proves focus and engine delivery but does not reproduce iPhone Safari's activation rules or accessory keyboard bars. Focus on request, retry on a trusted touch gesture during an active request, and record the phone check for post-deploy. The host pointer surface captures touches outside the iframe, so temporarily select the existing `none` control layout while the native input is active, and restore the latest requested controls afterwards. Preserve the host's existing input isolation and clean up on pause/disposal.
