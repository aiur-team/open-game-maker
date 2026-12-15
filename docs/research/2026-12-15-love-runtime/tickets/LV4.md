# LV4 — One boot path for external shims (bootExternalGame) and one binding skeleton

**Kind:** implementation · **Complexity:** 2 · **Estimate:** 1.5 agent-days · **Lane:** runtime
**Depends on:** LV3 · **Serializes with:** LV6, LV10 · **Gates:** none · **Tracker:** held (`hold:kevin-review`)

[Pack index](../README.md) · [Plan](../plan.md) · [Requirements](../requirements.md) · [Build order](../build-order.md)

## Outcome

Every packaged shim boots through `bootExternalGame`: jsloop, emscripten and the standalone template use one shared binding and lifecycle skeleton, and the template no longer has its own `createShimHostV1`-over-headless-`boot` path.

## Scope

- Extract the shared ~15-line binding, release-on-blur/pause and lifecycle skeleton from `packages/sdk/src/shim-jsloop/boot.ts:15-93` and the branch's `shim-emscripten/external.ts:7-66` into `packages/sdk/src/shim-core/external.ts`. Keep each family's own binding semantics behind a parameter (jsloop builds a ticked player-0 frame; emscripten forwards one action per player).
- Move the restore wait, checkpoint (`host.events.emit("checkpoint")`) and `canCapture` gating from the branch's `external.ts:24,47-51` into the shared helper.
- Change `packages/game-repo-template/templates/standalone/src/main.ts:3-31` to boot through `bootExternalGame` with the shared helper.
- Routing through `ShimAdapterV1.boot` instead of `launchJsLoop`/`bootEmscripten` stays out of scope.

## Non-goals

No behaviour change for jsloop games.

## Reuse target

Both wrappers; `bootExternalGame`; `createShimHostV1`.

## Acceptance

- [ ] jsloop, emscripten and the template use the shared skeleton; no local copies remain
- [ ] Signal Drift (jsloop) and emscripten conformance pass unchanged
- [ ] A rendered standalone template boots through `bootExternalGame` and passes its conformance test

## Test scenarios

| Scenario | Input | Expected |
|---|---|---|
| Restore order | pending restore resolves after 200 ms | engine starts after restore; ready after first frame |
| Checkpoint gate | capture before first checkpoint | `canCapture` false |

## Before building

Evidence was read at OGM main `aeb5922e9` and reviewed adversarially; refresh paths at pickup. A per-ticket deep dive
(`research-spike` step 3) writes `docs/research/LV4.md` before implementation is released.
