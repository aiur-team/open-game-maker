# LV4 — One adapter glue from ShimAdapterV1 to bootExternalGame

**Kind:** implementation · **Complexity:** 2 · **Estimate:** 1.0 agent-days · **Lane:** runtime
**Depends on:** LV3 · **Serializes with:** LV6 · **Gates:** none · **Tracker:** held (`hold:kevin-review`)

[Pack index](../README.md) · [Plan](../plan.md) · [Requirements](../requirements.md) · [Build order](../build-order.md)

## Outcome

A single exported `adaptShimToExternal(adapter, config, options)` builds the `ShimHostV1` from `ExternalGameContext`; shim-jsloop and shim-emscripten both use it and their duplicated glue is deleted.

## Scope

Add `packages/sdk/src/shim-core/external.ts` exporting `adaptShimToExternal`. Move the shared logic from `shim-jsloop/boot.ts:15-93` and `shim-emscripten/external.ts:7-66`: host construction, restore wait, checkpoint → `host.events.emit("checkpoint")`, `canCapture` gating, error reporting. Replace both call sites. Export via `@gm/sdk/shim-core`.

## Non-goals

No behaviour change for jsloop or emscripten games.

## Reuse target

Both existing wrappers; `createShimHostV1`.

## Acceptance

- [ ] Both families call `adaptShimToExternal`; neither keeps a local copy
- [ ] Signal Drift (jsloop) and emscripten conformance suites pass unchanged
- [ ] Unit test covers restore-before-boot order and checkpoint gating

## Test scenarios

| Scenario | Input | Expected |
|---|---|---|
| Restore order | pending restore resolves after 200 ms | `boot` called after restore, `ready()` after first frame |
| Checkpoint gate | capture requested before first checkpoint | `canCapture` false |

## Before building

Evidence was read at OGM main `aeb5922e9`; refresh paths at pickup. A per-ticket deep dive (`research-spike` step 3)
writes `docs/research/LV4.md` before implementation is released.
