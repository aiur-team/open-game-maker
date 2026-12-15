# LV5 — Shared web-runtime helpers extracted from shim-mgba and shim-jsloop

**Kind:** implementation · **Complexity:** 3 · **Estimate:** 2.0 agent-days · **Lane:** runtime
**Depends on:** none · **Serializes with:** LV6 · **Gates:** none · **Tracker:** held (`hold:kevin-review`)

[Pack index](../README.md) · [Plan](../plan.md) · [Requirements](../requirements.md) · [Build order](../build-order.md)

## Outcome

First-frame detection, frame fitting, stage-time glue patching, synthetic key edges and game-owned AudioContext control each exist once in `@gm/sdk/shim-core`, and shim-mgba (Loki) and shim-jsloop use them.

## Scope

Create `packages/sdk/src/shim-core/web/`: `first-frame.ts` (move `observeFirstFrame` from `shim-mgba/first-frame.ts`), `fit.ts` (`fitFrame(view, touch, screen, controls, {integerScale})` generalised from `shim-mgba/viewport.ts` `fitViewport`; mgba passes `integerScale:true`), `keys.ts` (held/blocked edge machine from `shim-jsloop/input.ts`, plus Safari keypad-arrow normalisation), `audio-context.ts` (capture of a game-created `AudioContext` + master gain + suspend/resume from `shim-jsloop/audio.ts`). Create `shim-core/stage-patch.ts` with `replaceOnce`/`replaceAnchors` from `shim-mgba/stage.ts:72` (Node-only entry). Update shim-mgba and shim-jsloop imports; keep shim-mgba's public exports (`fitViewport`, `observeFirstFrame`) as thin re-exports because open-games pins them.

## Non-goals

No change to Loki's behaviour; Loki moves onto these via #2699, not here.

## Reuse target

The five source files named above; their existing tests move with them.

## Acceptance

- [ ] Each helper has one implementation in shim-core
- [ ] shim-mgba and shim-jsloop tests pass unchanged
- [ ] open-games builds against a core bump with no Loki change
- [ ] `fitFrame` without `integerScale` fills the safe area; with it, matches the old whole-pixel output for the GBA screen

## Test scenarios

| Scenario | Input | Expected |
|---|---|---|
| Whole-pixel fit | 390×844 view, dpr 3, GBA 240×160, touch | same rect as old `fitViewport` |
| Free fit | same view, 320×180, `integerScale:false` | width = safe width, aspect kept |
| Safari arrows | `KeyboardEvent` code `Numpad8` from host injection | normalised to `ArrowUp` |

## Before building

Evidence was read at OGM main `aeb5922e9`; refresh paths at pickup. A per-ticket deep dive (`research-spike` step 3)
writes `docs/research/LV5.md` before implementation is released.
