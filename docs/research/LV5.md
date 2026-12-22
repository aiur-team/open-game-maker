# LV5 — shared web-runtime helpers

Verified against OGM main `3faa1fed0272a9793e5128ac9b2c69c1ec6497a3` and the
[LV5 ticket plan](2026-12-15-love-runtime/tickets/LV5.md). The mGBA shim owns WebGL first-frame observation, a
touch-aware viewport fit and checked EmulatorJS patches. The JS-loop shim separately owns a free canvas fit, synthetic
key edges and game-owned audio contexts. The shared implementations retain those family-specific call sites.

## Decisions

- Keep the public `fitViewport` entry and its device-pixel rounding. The shared `fitFrame` also supports a free fit for
  JS-loop and future prebuilt runtimes.
- Keep `fitIntegerPixels` separate: it observes and mutates a canvas and its parent, sets backing dimensions, and hides
  an undersized canvas. `fitFrame` only calculates a safe-area rectangle and preserves mGBA's fractional fallback.
- Keep first-frame observation as WebGL observation. JS-loop's explicit first-draw hook remains its readiness signal.
- Register contexts created by wrapped constructors as well as contexts made by the JS-loop factory. Adapters must route
  the game's destination to the registered master gain; registration does not intercept the game by itself.
- Keep exact staging patches in the Node-only stage entry. Reject missing, duplicate or out-of-order section boundaries.
- Serialize #2699's mGBA changes after #3106. When House of Loki adopts the packaged shim, remove its local
  `games/house-of-loki/src/first-frame.ts` and `viewport.ts` copies; its current vendored SDK is unchanged here.
