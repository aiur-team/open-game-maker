# LV6 — Prebuilt-runtime profile in shim-emscripten

**Kind:** implementation · **Complexity:** 3 · **Estimate:** 3.0 agent-days · **Lane:** runtime
**Depends on:** LV3, LV4, LV5 · **Serializes with:** none · **Gates:** none · **Tracker:** held (`hold:kevin-review`)

[Pack index](../README.md) · [Plan](../plan.md) · [Requirements](../requirements.md) · [Build order](../build-order.md)

## Outcome

shim-emscripten can boot a runtime shipped as prebuilt classic-script glue + wasm: patched at stage time, paused through its main-loop handle, with cloud saves from its MEMFS save directory, host input as synthetic keys, captured audio, first frame and canvas fit, all through the V1 contract.

## Scope

Extend `shim-emscripten/config.ts` with `runtime: {kind:"native-bridge"} | {kind:"prebuilt", glue, wasm, factoryGlobal, patches:[{anchor, replacement, what}], pause:"pauseMainLoop"|"browserMainLoop", saveRoot}`. In `runtime.ts` add the prebuilt path: load the classic script, call the factory with `noInitialRun`/`locateFile`/`preRun`; in `preRun` attach `createExternalStorage({memfs})` to the exported `FS` and restore; detect writes to declared save files (wrap `FS.write`/`FS.close`, debounce 500 ms) → checkpoint; checkpoint on hidden/pagehide; pause/resume via the declared handle; keys via LV5 `keys.ts` on a private element; audio via LV5 `audio-context.ts`; first frame via LV5; canvas via LV5 `fitFrame`. In `stage.ts` apply declared patches with `stage-patch.ts` (missing anchor fails the stage). First-hour checks: the pinned love.js exports `pauseMainLoop` and pausing freezes updates; FS is reachable after the export patch.

## Non-goals

No LÖVE-specific code (LV7). No SDL2 native bridge (deferred).

## Reuse target

LV4 glue, LV5 helpers, `createExternalStorage`, `beginWasmStartup`.

## Acceptance

- [ ] A synthetic prebuilt fixture passes the 8 conformance scenarios
- [ ] A missing patch anchor fails stage before any output
- [ ] Save written by the runtime is captured within 1 s and restored before main
- [ ] No `eval` reaches the page (CSP test with the games-host policy)

## Test scenarios

| Scenario | Input | Expected |
|---|---|---|
| Save on write | fixture writes `save.txt` | checkpoint within 1 s; capture contains the file |
| Restore first | host restore with `save.txt` | file present before `callMain` |
| Pause | host pause | no main-loop ticks for 2 s; audio context suspended |
| Bad anchor | patch anchor absent | stage throws naming the patch |

## Before building

Evidence was read at OGM main `aeb5922e9`; refresh paths at pickup. A per-ticket deep dive (`research-spike` step 3)
writes `docs/research/LV6.md` before implementation is released.
