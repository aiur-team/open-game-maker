# LV3 — Revive the Emscripten shim (#2703) on current main

**Kind:** implementation · **Complexity:** 2 · **Estimate:** 1.0 agent-days · **Lane:** runtime
**Depends on:** none · **Serializes with:** LV4, LV6 · **Gates:** Reopen #2703 or supersede it (Kevin approved revival 2026-12-15) · **Tracker:** held (`hold:kevin-review`)

[Pack index](../README.md) · [Plan](../plan.md) · [Requirements](../requirements.md) · [Build order](../build-order.md)

## Outcome

`@gm/sdk/shim-emscripten` (native-bridge profile, SDL3) is merged on main with its tests green, exactly as reviewed in PR #2767, so later tickets extend one family.

## Scope

Merge current `main` into `aiur/2703-cloud` (@ `5de3461e3`). Resolve the 2 conflicts: drop the branch hunk in `packages/sdk/src/core/runtime.ts` (main already accepts `'error'`); re-add `fail?(error)` to `ExternalGameContext` and wire it in `packages/sdk/src/external/boot-session.ts` next to the existing `runtime_failed` sends. Align the fixture compatibility string with main's Emscripten pin 5.0.4 (`packages/sdk/scripts/build-browser-wasm.mjs:11`). Run SDK unit tests and the gm-verify browser conformance lane.

## Non-goals

No new profile, no LÖVE code, no behaviour change.

## Reuse target

PR #2767 as is; `docs/reference/shim-emscripten.md`.

## Acceptance

- [ ] `pnpm --filter @gm/sdk test` passes including the 17 shim-emscripten tests
- [ ] `shim-emscripten.browser.test.ts` passes 8/8 conformance scenarios
- [ ] jsloop, mgba, luanti and freeciv suites unchanged

## Test scenarios

| Scenario | Input | Expected |
|---|---|---|
| Conformance | gm-verify browser lane | 8/8 scenarios pass |
| Startup failure | factory throws before ready | host receives `error{code:"shim-startup"}` |

## Before building

Evidence was read at OGM main `aeb5922e9`; refresh paths at pickup. A per-ticket deep dive (`research-spike` step 3)
writes `docs/research/LV3.md` before implementation is released.
