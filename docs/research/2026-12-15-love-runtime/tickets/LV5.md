# LV5 — Shared web-runtime helpers extracted from shim-mgba and shim-jsloop

**Kind:** implementation · **Complexity:** 3 · **Estimate:** 2.0 agent-days · **Lane:** runtime
**Depends on:** none · **Serializes with:** LV6, #2699 · **Gates:** Hold or order #2699 (open, agent:queued) so it does not edit shim-mgba concurrently · **Tracker:** held (`hold:kevin-review`)

[Pack index](../README.md) · [Plan](../plan.md) · [Requirements](../requirements.md) · [Build order](../build-order.md)

## Outcome

First-frame detection, frame fitting, stage-time glue patching, synthetic key edges and game-owned AudioContext control each exist once in `@gm/sdk/shim-core`, and shim-mgba and shim-jsloop use them.

## Scope

Create `packages/sdk/src/shim-core/web/`:
- `first-frame.ts`: move `observeFirstFrame` from `shim-mgba/first-frame.ts` (internal; no re-export, per `no-backwards-compat`). Fix the relative import in `packages/gm-verify/fixtures/shims/browser-game.ts:6`.
- `fit.ts`: `fitFrame(view, touch, screen, controls, {integerScale})` from `shim-mgba/viewport.ts` `fitViewport`. Keep `fitViewport` exported from `@gm/sdk/shim-mgba` (public, `index.ts:22`; #2699 keeps it) as a call to `fitFrame` with `integerScale:true`. Record why `fitIntegerPixels` (`packages/sdk/src/core/integer-pixels.ts`, DOM-based, public via `@gm/sdk/core`) stays separate, or fold it in.
- `keys.ts`: the held/blocked edge machine from `shim-jsloop/input.ts`, plus Safari keypad-arrow normalisation (love.js issue #114).
- `audio-context.ts`: master gain + suspend/resume over a game-owned `AudioContext`, generalised from `shim-jsloop/audio.ts:13-16,59` so the context can come from a constructor wrap as well as `makeContext` injection.
- `packages/sdk/src/shim-core/stage-patch.ts` (Node-only): `replaceOnce` from `shim-mgba/stage.ts:72` (private today) plus a new `replaceAnchors`.
- Add to #2699's notes: Loki main has its own copies (`games/house-of-loki/src/{first-frame,viewport}.ts`); drop them once it moves to the packaged shim.

## Non-goals

No Loki behaviour change. Loki pins a vendored SDK tarball, so nothing breaks at merge; it adopts these through #2699.

## Reuse target

The five source files named above; their tests move with them.

## Acceptance

- [ ] Each helper has one implementation in shim-core
- [ ] shim-mgba, shim-jsloop and gm-verify fixture tests pass
- [ ] `fitViewport` output unchanged for the GBA screen
- [ ] `fitFrame` without `integerScale` fills the safe area

## Test scenarios

| Scenario | Input | Expected |
|---|---|---|
| Whole-pixel fit | 390×844, dpr 3, 240×160, touch | same rect as old `fitViewport` |
| Free fit | same view, 320×180, `integerScale:false` | width = safe width, aspect kept |
| Safari arrows | host injection, code `Numpad8` | normalised to `ArrowUp` |

## Before building

Evidence was read at OGM main `aeb5922e9` and reviewed adversarially; refresh paths at pickup. A per-ticket deep dive
(`research-spike` step 3) writes `docs/research/LV5.md` before implementation is released.
