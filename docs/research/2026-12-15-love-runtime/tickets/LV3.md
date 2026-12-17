# LV3 — Revive the Emscripten shim (#2703) on current main

**Kind:** implementation · **Complexity:** 2 · **Estimate:** 1.0 agent-days · **Lane:** runtime
**Depends on:** none · **Serializes with:** LV4, LV6 · **Gates:** Reopen #2703 or supersede it (Kevin approved revival 2026-12-15) · **Tracker:** held (`hold:kevin-review`)

[Pack index](../README.md) · [Plan](../plan.md) · [Requirements](../requirements.md) · [Build order](../build-order.md)

## Outcome

`@gm/sdk/shim-emscripten` (native-bridge profile, SDL3) is merged on main with its tests green, as reviewed in PR #2767, so later tickets extend one family.

## Scope

Merge current `main` into `aiur/2703-cloud` (@ `5de3461e3`). Resolve the 2 conflicts found by merge-tree: drop the branch hunk in `packages/sdk/src/core/runtime.ts` (main already accepts `'error'`); re-add `fail?(error)` to `ExternalGameContext` and wire it in `packages/sdk/src/external/boot-session.ts`, which already sends `runtime_failed` (lines 86, 99, 113). **Error codes:** main's `runtime_failed` is the surviving host code; the branch's `ShimHostV1.reportError` (`shim-startup`/`shim-runtime`) maps onto it rather than adding a second code. Align the fixture compatibility string with main's Emscripten 5.0.4 (`packages/sdk/scripts/build-browser-wasm.mjs:11`).

## Non-goals

No new profile, no LÖVE code.

## Reuse target

PR #2767; `docs/reference/shim-emscripten.md`.

## Acceptance

- [ ] SDK tests pass including the 17 shim-emscripten tests (12 runtime + 5 stage)
- [ ] `shim-emscripten.browser.test.ts` passes 8/8 conformance scenarios
- [ ] jsloop, mgba, luanti and freeciv suites unchanged

## Test scenarios

| Scenario | Input | Expected |
|---|---|---|
| Startup failure | factory throws before ready | host receives `runtime_failed`; no second error code |

## Before building

Evidence was read at OGM main `aeb5922e9` and reviewed adversarially; refresh paths at pickup. A per-ticket deep dive
(`research-spike` step 3) writes `docs/research/LV3.md` before implementation is released.
