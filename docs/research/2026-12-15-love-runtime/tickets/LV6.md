# LV6 — Prebuilt-runtime profile in shim-emscripten, loadable by the games-host frame

**Kind:** implementation · **Complexity:** 4 · **Estimate:** 4.5 agent-days · **Lane:** runtime
**Depends on:** LV3, LV4, LV5 · **Serializes with:** none · **Gates:** none · **Tracker:** held (`hold:kevin-review`)

[Pack index](../README.md) · [Plan](../plan.md) · [Requirements](../requirements.md) · [Build order](../build-order.md)

## Outcome

shim-emscripten boots a runtime shipped as prebuilt classic-script glue + wasm inside the real games-host frame: patched at stage time, paused through its main-loop handle, cloud saves from its MEMFS save directory, synthetic input with native input masked, captured audio, first frame and canvas fit, all through the V1 contract.

## Scope

- Config: `runtime: {kind:"native-bridge"} | {kind:"prebuilt", glue, wasm, factoryGlobal, patches:[{anchor, replacement, what}], pause:"pauseMainLoop"|"browserMainLoop", saveRoot, payloads:[{path, file}]}` in `shim-emscripten/config.ts`.
- **Frame loader:** `packages/host/src/frame-runtime.ts` loads classic scripts as blob URLs (lines 368-383) and patches only `fetch` (230-240), not XHR, so `document.currentScript`/`scriptDirectory` and `file_packager`-style XHR fail. Require an explicit `locateFile` mapping every file to its admitted URL; fetch each payload (for LÖVE, `game.love`) and `FS.writeFile` it in `preRun`; never rely on `scriptDirectory` or XHR.
- **Saves:** in `preRun`, `createExternalStorage({memfs})` + `attachMemfs(FS)` (`external/storage.ts:233`) and restore; detect writes to declared save files (wrap `FS.write`/`FS.close`, debounce 500 ms) → checkpoint; checkpoint on hidden/pagehide.
- **Pause:** the declared handle; resume resets frame time.
- **Input:** host actions via LV5 `keys.ts` onto a private element; physical input masked (patch hooks declared per preset in LV7).
- **Audio:** LV5 `audio-context.ts` over the context the glue creates (constructor wrap installed before the glue runs).
- **Viewport:** LV5 `fitFrame`; delete the branch's `fitCanvas` (`shim-emscripten/runtime.ts:104`).
- **Stage:** apply declared patches with `stage-patch.ts`; a missing anchor fails the stage.
- First-hour checks: the pinned love.js exports `pauseMainLoop` (present in `src/compat/love.js`) and pausing freezes updates.

## Non-goals

No LÖVE-specific patches (LV7). No SDL2 native bridge (deferred).

## Reuse target

LV4 skeleton, LV5 helpers, `createExternalStorage`, `beginWasmStartup`.

## Acceptance

- [ ] A synthetic prebuilt fixture boots **inside the games-host frame runtime** (`frame-runtime.ts`) under the production CSP (`services/games-host/src/frame-bootstrap.ts:153`) and passes 8/8 conformance scenarios
- [ ] A missing patch anchor fails stage before output
- [ ] A save written by the runtime is captured within 1 s and restored before main
- [ ] `fitCanvas` is gone; one fit implementation remains

## Test scenarios

| Scenario | Input | Expected |
|---|---|---|
| Frame load | fixture with a payload file in the real frame runtime | payload in FS before main; no XHR |
| Save on write | fixture writes `save.txt` | checkpoint within 1 s |
| Pause | host pause | no ticks for 2 s; audio suspended |
| Bad anchor | anchor absent | stage throws naming the patch |

## Before building

Evidence was read at OGM main `aeb5922e9` and reviewed adversarially; refresh paths at pickup. A per-ticket deep dive
(`research-spike` step 3) writes `docs/research/LV6.md` before implementation is released.
