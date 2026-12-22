# Spike A: the OGM shim layer and what a LÖVE (love.js) family can reuse

Evidence baseline: OGM `origin/main` @ `aeb5922e9` (2026-12-15). Branches were fetched read-only. Issue and PR states come from `gh api` (REST) on 2026-12-15.

> **Correction to the brief.** PR #2767 ("Emscripten/SDL shim package with a licence-free proof game") has **head `aiur/2703-cloud` @ `5de3461e3`**. `aiur/shim-proof-prerequisites` @ `3265a4acd` was only its *base* branch, and it is **already an ancestor of `origin/main`** (`git merge-base --is-ancestor` → true). That branch has no Emscripten files. The unmerged Emscripten/SDL work is the two commits `6d928c63a` and `5de3461e3` on `aiur/2703-cloud` (Kevin Weaver, 2026-12-12). #2703 closed `not_planned` on 12-14 with this note: "Closed on Kevin's call 12-14: Miyoo direction A (#2933) … native handheld export stack is replaced. Branch kept." On 12-13 the merge lane had already bounced it for conflicts with main.

---

## 1. The shim-core V1 contract on main

Files: `packages/sdk/src/shim-core/{contract,host,manifest,stage,startup,index}.ts`. Exported as `@gm/sdk/shim-core` and `@gm/sdk/shim-core/stage` (Node-only) in `packages/sdk/package.json:119-126`. The spec is `docs/reference/shim-standard.md` (#2693, closed 12-12).

**`contract.ts`**
```ts
export const SHIM_PROTOCOL_VERSION = 1;
export type ShimCapabilitiesV1 = Readonly<{ input: boolean; audio: boolean; saves: boolean }>;
export type ShimRuntimeV1<Save, Caps> = { setPaused(paused: boolean): void; dispose(): void }
  & ShimHook<Caps['input'], { dispatchInput(frame: ActionFrame): void }>
  & ShimHook<Caps['audio'], { setVolume(settings: PlayerSettings): void }>
  & ShimHook<Caps['saves'], { captureSave(): SaveData<Save> | Promise<SaveData<Save>> }>;
export interface ShimHostV1<Save> { capabilities; viewport; settings; startupRestore?: ShimStartupRestoreV1<Save>;
  onInput(cb): () => void; loadProgress(p: ShimLoadProgressV1): void; ready(): void; }
export interface ShimAdapterV1<Config, Save, Caps> { family: string; protocolVersion: 1; capabilities: Caps;
  configureManifest(manifest, config): GameManifest; boot(config, host): ShimRuntimeV1 | Promise<ShimRuntimeV1>; }
```
`ShimStartupRestoreV1` is `{kind:'available', save}` or `{kind:'pending', wait()}`.

**`host.ts`.** `createShimHostV1(runtime, { loadReport, startupRestore? })` wraps a headless SDK `boot()` runtime. Its subscriptions are scoped. A pending restore races a timeout, giving `TimeoutError` or `AbortError` on dispose. `ready()` throws if restore is incomplete. It also dispatches `gm-frame-ready` and sends `load.progress{phase:'ready'}` followed by `load.done`, once only.

**`manifest.ts`.** `withShimManifestDefaults(manifest, {actions?, controls?, controlBindings?})` keeps the shim's action IDs. The game supplies labels, layouts and keyboard overrides.

**`stage.ts`.** `ShimStageV1<Config>.stage(config, pins: {upstreamVersion, inputs:[{path, sha256}]}) → {upstreamVersion, outputs}`. The family must verify containment, hashes, version and patch anchors before it exposes output.

**`startup.ts`.** `beginWasmStartup(runtime)` sends a heartbeat `load.progress` every 10 s for up to 120 s. Its `fail(err)` maps OOM-looking errors to `runtime-out-of-memory`. Used by shim-mgba (`shim-mgba/boot.ts:3`).

**`wasm-recipe.test.ts`** covers `packages/sdk/scripts/build-browser-wasm.mjs`, the generic Emscripten **5.0.4** link recipe documented in `docs/reference/external-game-import.md` §"Emscripten browser artifacts". Its output is `engine.mjs|.wasm|.data` plus `wasm-runtime.json`, which goes into `gm.manifest.json` as `wasmRuntime`.

**What a new family implements.** It exports `xAdapter satisfies ShimAdapterV1<XConfigV1, Save, caps>` (browser) and `xStage: ShimStageV1<XConfigV1>` (Node). It honours the lifecycle rules in shim-standard.md:
- one host pause, which freezes the simulation and audio;
- release held input on blur, pause and dispose;
- reset frame time on resume;
- suppress native menus and polling;
- call `ready()` only after a real first frame;
- run the `wasmRuntime` preflight before engine start.

**Which families implement V1 today**

| Family | V1? | Evidence |
|---|---|---|
| `shim-jsloop` | **Yes** | `shim-jsloop/index.ts`: `jsloopAdapter … satisfies ShimAdapterV1<JsLoopConfigV1, Uint8Array, …>`. `stage.ts` implements `ShimStageV1`. #2704 closed completed 12-15. |
| `shim-mgba` | No | It exports `bootMgba` and `createMgbaModule` (a `GameModule`). Its only shim-core import is `beginWasmStartup`. |
| `shim-luanti` | No | `createLuantiAdapter(input): LuantiAdapter` (`runtime.ts:89`) is its own type. |
| `shim-freeciv` | No | `mountFreecivClient` and `createFreecivWorkerBridge`. |
| `shim-emscripten` | Unmerged (branch) | `emscriptenAdapter satisfies ShimAdapterV1<…, never, {input,audio:true, saves:false}>` |

#2699 ("Move the mGBA, Luanti and Freeciv shims onto the shim standard") is **open**. House of Loki (Open Games `games/house-of-loki`) imports only `@gm/sdk/core` on open-games main. Its packaged-shim conversion lives on open-games `aiur/1855` @ `334a12e95`.

---

## 2. The second, older external adapter, and how V1 shims actually ship

`@gm/sdk/external` (`packages/sdk/src/external/`, from #2630, #2700, #2701 and #2702, all closed) is **the layer that actually owns the bridge, startup save hold, checkpointing, pause policy and host input for imported games**:

- `bootExternalGame(options: {manifest, adapter: ExternalGameAdapter, build, hostOrigin?, canvas?})` in `external/boot.ts:68`.
- `ExternalGameAdapter` = `{ start(ctx), pause, resume, dispose, input: ExternalInput, storage?: {config: ExternalStorageConfig, beforeCapture?, canCapture?}, settings?, viewport?, state? }` (`boot.ts:30-47`).
- `ExternalGameContext` = `{ host, firstFrame, renderedFrame, progress, attachCanvas, isPaused, signal, storage? }`.
- **Storage (#2700).** `createExternalStorage({saveSchemaVersion, compatibility, localStorage?, indexedDB?, memfs?: {root, files}})` (`external/storage.ts:22,192`) has `attachMemfs(fs)`, `capture()` and `restore()`. `external/storage/memfs.ts:1` says it is "the filesystem surface available once an Emscripten module finishes its noInitialRun factory". **This already covers LÖVE's save directory.** Limits: `IMPORTED_SAVE_MAX_BYTES = 8 MiB`, 256 files (`contracts/src/imported-saves.ts:4-5`), default 4 MiB per scope.
- **Audio (#2702).** `createImportedAudio(audio, backend: pcm|worklet|media)` (`external/audio.ts:41`) bridges ScriptProcessor, worklet and media audio into the SDK graph that the iPhone mirror can rebuild.
- Input: `createExternalInput` (`external/input.ts:230`). Pointer (#2701): `connectExternalPointer` and `createDomPointerSink` (`external/pointer.ts`).

**Key reuse finding.** Both V1 families wrap their `ShimAdapterV1` runtime inside `bootExternalGame`, building a `ShimHostV1` out of `ExternalGameContext` by hand:
- main `shim-jsloop/boot.ts:15-93` (`bootJsLoop`);
- branch `shim-emscripten/external.ts:7-66` (`createEmscriptenExternalAdapter`).

The two wrappers are near-duplicates. A third family should **extract a single `shimExternalAdapter(adapter, config)` helper** into `shim-core` or `external` rather than writing a third copy.

---

## 3. shim-jsloop on main: what it is and what is general

`packages/sdk/src/shim-jsloop/`:

| File | Lines | Role |
|---|---|---|
| `runtime.ts` | 260 | `launchJsLoop` |
| `clock.ts` | 139 | `createJsLoopClock`: virtual RAF, timers and `performance.now` |
| `input.ts` | 79 | `createJsLoopInput` |
| `audio.ts` | — | `createJsLoopAudio` |
| `workers.ts` | 103 | `createJsLoopWorkerScope` |
| `stage.ts` | 373 | `jsloopStage` |
| `transform*.ts` | 99 and 290 | AST rewrite of game modules |
| `boot.ts` | 93 | `bootJsLoop` |

Doc: `docs/reference/shim-jsloop.md`. Proof: the Signal Drift fixture and `packages/sdk/test/shim-jsloop-conformance.ts` (412 lines, `signalDriftConformance`).

jsloop is built for **JS games whose source is transformed at stage time**: clock, input and audio call sites are rewritten by `transform-visitor.ts`. A compiled Emscripten engine (love.wasm) has no JS source to transform. So:

- **Do not use jsloop as the LÖVE family.** Clock virtualization is unnecessary because Emscripten exposes `emscripten_pause_main_loop`. The transform profile is irrelevant.
- **Reusable ideas and code (lift or share them, don't copy):**
  - **Audio.** `createJsLoopAudio` (`audio.ts:13-80`) has a per-context master gain, suspends and resumes on pause, gates on trusted-gesture unlock, and knows about the `__ogmAudioOutput` mirror. It is generic over "game-owned `AudioContext`s". A love.js JS-side profile could register the OpenAL WebAudio context through the same object if we wrap `AudioContext` construction before love.js loads. That needs a small generalisation, because today `context()` is reached via transformed call sites.
  - **Input.** `createJsLoopInput` (`input.ts:6-79`) shows the held/blocked edge logic for synthetic `KeyboardEvent`s from `ActionFrame`s, including release on blur and pause and Escape/Start reservation. The same edge logic applies when feeding Emscripten's DOM key listeners. It is worth extracting the edge state machine instead of rewriting it.
  - **Bridge wiring.** `bootJsLoop` shows how to feed `bootExternalGame` (see §2).
  - Not needed for LÖVE: `workers.ts` (love.js compat has no workers) and `clock.ts`.

---

## 4. The unmerged Emscripten/SDL shim (`origin/aiur/2703-cloud`, PR #2767)

**What exists:** 28 files, +2543/−8 vs its base (`git diff --stat 3265a4acd origin/aiur/2703-cloud`).

- **SDK `packages/sdk/src/shim-emscripten/`**
  - `index.ts` (33) exports `emscriptenAdapter`, `createEmscriptenGameAdapter`, `emscriptenConfigV1Schema` and `EmscriptenConfigV1`.
  - `config.ts` (127): zod/mini schema. Fields: `version`, `sourceRevision` (40-hex), `artifactSha256`, `files{factory .mjs, wasm, data?}` (same stem), `mount`, `stage{sourceDir, publicDir}`, `canvasId`, `viewport{width,height}`, `audio: 'sdl3'|'openal'`, `args?`, `input: Record<action, key{scancode,keycode} | pad-button | pad-axis | pad-stick>`, `save?{saveSchemaVersion, compatibility, memfs{root, files}}`. Escape (41/27) and Start (6) are reserved; `hostPause` is a reserved action.
  - `runtime.ts` (341): `bootEmscripten(config, host, {storage, onRenderedFrame, onSaveCheckpoint})`. It sets factory opts `noInitialRun`, `locateFile` (admitted map only), `monitorRunDependencies` → `loadProgress`, `onAbort` and `ogmSaveCheckpoint`. It verifies the bridge exports, attaches MEMFS storage, then calls `_ogm_emscripten_configure` and `callMain(args)`. Its handlers: `setPaused` → `_ogm_emscripten_pause` (latched during boot), `setVolume` → `_ogm_emscripten_audio(gain, paused)`, `dispatchInput` → `_ogm_sdl_key`/`_pad_button`/`_pad_axis`, viewport → `_ogm_emscripten_resize` with DPR ≤ 2.
  - `external.ts` (66): `ExternalGameAdapter` glue (see §2). The checkpoint emits `host.events.emit('checkpoint')`, and `canCapture` is gated on the first checkpoint.
  - `stage.ts` (140): `emscriptenStage: ShimStageV1`, `emscriptenArtifactDigest(files)` and `emscriptenNativeDir`. It verifies revision, hashes, wasm magic and a fresh output dir.
  - `native/bridge.c` (275), `bridge.h` (15), `openal.c` (67), `toolchain.cmake` (45). See below.
  - `fixture/main.c` (160) with `CMakeLists.txt` and `seed.txt`: an original SDL3 fixture (CC0, no upstream assets).
  - Tests: `runtime.test.ts` (12 tests), `stage.test.ts` (5 tests), `test-config.ts`.
- **gm-verify.** `test/shim-emscripten.browser.test.ts` (316) registers `registerShimConformance(test, …)` at line 208. Fixtures: `fixtures/shims/emscripten/{entry,factory,game,host}.mjs`. The browser lane uses a **synthetic factory plus a tiny WASM counter**, not the compiled SDL fixture.
- **Core touches.**
  - `shim-core/contract.ts`: optional `ShimHostV1.reportError?(kind:'startup'|'runtime')`.
  - `shim-core/host.ts`: its implementation, sending `error{code:'shim-startup'|'shim-runtime'}`.
  - `external/boot.ts`: `ExternalGameContext.fail?(error)`.
  - `core/runtime.ts`: `RuntimeSender` accepts `'error'`.
  - `package.json`: `./shim-emscripten` and `./shim-emscripten/stage` exports.
  - `scripts/build.mjs`: copies `native/` into dist.
- **Docs.** `docs/reference/shim-emscripten.md` (84).

**Native bridge (`native/bridge.c`, `toolchain.cmake`).** `ogm_emscripten_sdl(target sdl3|openal)` adds `bridge.c`. Link flags: `-sUSE_SDL=3 -sMODULARIZE=1 -sEXPORT_ES6=1 -sDYNAMIC_EXECUTION=0 -sWASM_WORKERS=0 -sEXIT_RUNTIME=0 -sFORCE_FILESYSTEM=1`, plus exported `_ogm_*` functions. It `--wrap`s these symbols:
- `SDL_Init`, `SDL_InitSubSystem`, `SDL_RenderPresent`, `SDL_GL_SwapWindow` (first-frame detection);
- `emscripten_*gamepad*` (hides physical pads);
- `emscripten_get_device_pixel_ratio`, `emscripten_set_resize_callback_on_thread`;
- either the SDL3 audio device and stream functions or `alcMakeContextCurrent`/`alcDestroyContext`/`alcCloseDevice`.

The bridge sets the hint `SDL_HINT_EMSCRIPTEN_KEYBOARD_ELEMENT="#none"` (no DOM keyboard), injects keys with `SDL_PushEvent` (SDL3 `event.key.key/down`), and creates an SDL3 virtual joystick. Pause and resume use `emscripten_pause_main_loop`/`resume`. Audio uses SDL3 device gain or the OpenAL path in `openal.c`, which calls `emscripten_alcDevicePauseSOFT`/`ResumeSOFT` and `alListenerf(AL_GAIN)`.

**Completeness.** These parts are done: the TS lifecycle, schema, stage, unit tests, synthetic-browser conformance ("real opaque Chromium conformance 8/8 passed" per the #2703 workpad comment, 12-12) and docs.

These are **not done**, per `shim-emscripten.md` §"Remaining proof gates":
- the compiled native SDL3 fixture never ran in the conformance kit;
- no signed-in draft with the real #2700 save backend;
- no SuperTux proof;
- no physical phone audio check.

**Divergence from main.**
- 195 first-parent commits on main since base `3265a4acd` (12-12 → 12-15).
- `git merge-tree --write-tree origin/main origin/aiur/2703-cloud` → **2 conflicting files**: `packages/sdk/src/core/runtime.ts` and `packages/sdk/src/external/boot.ts`. `package.json` and `build.mjs` auto-merge.
- Both conflicts are small. Main already has the same `RuntimeSender … 'error'` type (`core/runtime.ts:24-25,102`), so drop the branch hunk. Main split `external/boot.ts` into `boot-session.ts` and friends, so re-add `fail?` to `ExternalGameContext` and wire it in `boot-session.ts` (which already sends `runtime_failed` at lines 99 and 113).
- The other 26 files are additive (new directory and new tests).
- One more inconsistency: the branch's fixture compatibility string says `emscripten-7.0.5-sdl3-3.4.2`, while main's `build-browser-wasm.mjs:11` pins **Emscripten 5.0.4**. One toolchain pin needs choosing.

**Is reviving it the right base for love.js?** Yes for the **TS/L1 half**, but **not as-is for the native half**:

| Concern | Branch today | love.js 11.5 reality | Change needed |
|---|---|---|---|
| SDL version | SDL3 only (`-sUSE_SDL=3`; SDL3 event fields, `SDL_AttachVirtualJoystick` desc API) | LÖVE 11.x is **SDL2** (`USE_SDL=2`) | Add an SDL2 profile: a `bridge-sdl2.c` with `SDL_KEYDOWN` + `keysym.scancode/sym` and `SDL_JoystickAttachVirtual`, and `config.sdl: 2|3`. Or use the JS-only seam (next row). |
| Native rebuild | Requires linking `bridge.c` into the game with OGM's toolchain.cmake | Stock love.js (Davidobot) ships a prebuilt `love.js`/`love.wasm`. Rebuilding LÖVE + megasource with OGM flags is a heavy toolchain project. *(love.js internals in this table are from general knowledge; verify against the pinned love.js release.)* | Add a **"prebuilt" JS-only seam** to shim-emscripten. Pause and resume via the Emscripten runtime's `pauseMainLoop`/`resumeMainLoop` (or `Browser.mainLoop`) if the build exports them. Redirect keyboard by setting `ENV.SDL_EMSCRIPTEN_KEYBOARD_ELEMENT` in `preRun` (SDL hints read env vars) to a private element and dispatch synthetic `KeyboardEvent`s there, reusing the jsloop edge logic. Mask physical pads via a `navigator.getGamepads` shim on the frame. First frame via a canvas or RAF observer, as in `shim-mgba/first-frame.ts` `observeFirstFrame`. Keep the native bridge path for games we build from source. |
| Factory format | `.mjs` ES6 `MODULARIZE` factory, `DYNAMIC_EXECUTION=0`, same-stem sidecars | love.js player is a classic script with a global factory, and a separate `game.js` file_packager loader + `game.data` | Accept a classic-script factory (main's threaded profile already does this via `globalThis.OgmWasmEngine`). Drop file_packager: stage `game.love` (zip of `game/`) as a pinned file, `FS.writeFile('/game.love', bytes)` before `callMain(['/game.love'])`, using the existing `args`. **CSP risk:** check stock love.js for `eval`/`new Function`. The draft CSP forbids it (see the `z.config({jitless:true})` note in shim-emscripten.md). If it trips, a rebuild is mandatory. |
| Save dir | `save.memfs {root, files}` + `ogm_emscripten_checkpoint()` from C | love.js mounts **IDBFS** at the save dir (`/home/web_user/love/<identity>`; the LÖVE game `a conf.lua identity`, files the game's two save files, (game source) and syncs on its own. IDBFS throws in sandboxed draft frames (`integration-families.md:46-49`). | Do not mount IDBFS (drop love.js's shell preRun). Use `createExternalStorage({memfs:{root, files}})` (main, #2700) with `attachMemfs(Module.FS)` before main. **Checkpoint trigger without C:** poll or wrap `FS.close`/`FS.write` on the declared files, or use host interval and pause saves (reasons `pause|checkpoint|interval|hidden` in `contracts/src/saves.ts:51`), with `canCapture` gated on no open write. |
| Audio | `openal.c` wraps alc* natively (SDL-agnostic, so love.js-compatible if rebuilt) | love.js audio = Emscripten `libopenal.js` over WebAudio `AudioBufferSourceNode`s. These **are** mirrorable on iPhone, unlike SDL's ScriptProcessor (`2630.md` §Frame audio). | Rebuild path: reuse `openal.c` unchanged. Prebuilt path: capture the `AudioContext` that libopenal creates (constructor wrap before script load) and drive suspend/resume and a master gain, i.e. generalise `createJsLoopAudio`. |
| Main loop | `emscripten_pause_main_loop` (bridge), latched during boot | Verify how the pinned love.js drives `love.run`: `emscripten_set_main_loop` vs ASYNCIFY | If it uses ASYNCIFY or a coroutine loop, pause must be implemented differently (e.g. gate inside the `love.run` hook or with a Lua-side `boot.lua` patch). This is the main technical unknown. |
| Canvas resize | `_ogm_emscripten_resize` → `SDL_SetWindowSize`; wraps the DPR and resize callbacks | the LÖVE game: 960×540, `resizable=true`, min 480×270, `highdpi=false`, uses `love.window.getSafeArea` | Rebuild path: same bridge. Prebuilt path: size the canvas CSS to the host safe rect (as in `jsloop runtime.ts:31-55` `fitCanvases`) and let SDL2's resize listener fire. Confirm `love.resize` is fired. |
| Threads | `WASM_WORKERS=0` single thread | love.js "release" uses pthreads, "compat" does not. the LÖVE game calls `love.thread` for weather (game source), guarded). | Use the **compat** (single-thread) build. Check that `love.thread` degrades. That check belongs in the game adapter. |

**Recommendation.** Revive `aiur/2703-cloud` by rebasing it onto main (2 trivial conflicts). Then generalise it rather than forking it:
1. Add `sdl: 2|3` and a "prebuilt" profile that needs no native link.
2. Extract the shared ShimHostV1 ↔ ExternalGameContext glue.
3. Add a thin **LÖVE preset** in L1 (`@gm/sdk/shim-emscripten/love` or `shim-love` that composes shim-emscripten). It owns the `.love` mount, IDBFS suppression, identity → save-root mapping and the classic love.js factory.

The the LÖVE game repo would then carry only a config and a manifest. The same preset would also serve any future LÖVE game. Note: #2703 was closed for a *product-direction* reason (handheld export dropped). The browser Emscripten shim itself was not rejected, but reopening it needs Kevin's sign-off.

---

## 5. gm-verify shim conformance kit (#2694, closed 12-13)

`packages/gm-verify/src/shims/conformance.ts` (298 lines) is exported as `@ogm/gm-verify/shims/conformance`. It is **also vendored into game repos as the `ogm-shim-kit` package by the core pin** (`game-repo-template/src/core-pin.ts:21-24`: `KIT = 'packages/gm-verify/src/shims/conformance.ts'`, `KIT_PACKAGE = 'ogm-shim-kit'`).

A family supplies `registerShimConformance(test, fixture: ShimConformanceFixture)`:
- `{ name, open(): ShimConformanceSession, saved?: ShimSaveSample{format, bytes, slot}, stages?: boolean }`
- The session implements `observe(): ShimObservation`, `releaseStartup`, `advance(n)`, `press(held)`, `pause('escape'|'start')`, `resume`, `blur`, `setVolume(v, mute)`, `dispose`, `close`, `save?{restore, capture, reopen}` and `stage?{rejectInvalidInput}`.
- `ShimObservation` (lines 7-23) needs **game-side counters**: `bridgeReady`, `startupHold`, `progress`, `renderedFrames`, `completions`, `order` (`restore`/`engine-read`/`render`/`complete`), `inputDowns`/`inputUps`, `nativeInputs`, `held`, `hostPauses`/`nativePauses`, `gameTicks`, `audioTicks`, `gain`, `registrations`.
- Scenarios (lines 98-250): `boot.after-render`, `input.once`, `pause.owned`, `pause.frozen`, `audio.settings`, `save.round-trip`, `stage.reject-before-output`, `teardown.releases`.

Examples:
- `packages/sdk/test/shim-jsloop-conformance.ts` (412 lines) with `gm-verify/test/shim-jsloop-conformance.test.ts` (6 lines);
- the branch's `shim-emscripten.browser.test.ts` (316 lines plus 4 fixture `.mjs`);
- the template's `tests/conformance.test.ts`, which imports `ogm-shim-kit`.

**For LÖVE** we need an original CC0 `.love` fixture (a tiny `main.lua`) that exposes tick, audio, input and save counters, plus a session wrapper. Stock love.js has no Lua→JS bridge, so the fixture should expose counters through a MEMFS file read via `Module.FS` or a pixel probe. Budget for this: it is the bulk of the test effort.

---

## 6. Import path, standalone repo shape and pins

- **`gm games import`** (`packages/gm-cli/src/external-import/{import,recipe,sandbox,artifact,catalog,process,checkout-filters,ignored-inputs,cleanup}.ts`, doc `docs/reference/external-game-import.md`). It runs in **fork mode**: "fork an approved source repository … The source and any changes stay in the fork". The JSON recipe pins `upstream{repository, revision}`, `engine`, `adapter{name, version, revision, evidence{path, sha256}}`, `licenses[]`, `capabilities[]` and `build{install, build, artifact}`. `import-build` runs in a no-network `codex sandbox`. Status lives in `.git/ogm-import.json`. **Submodules and Git LFS are refused.**
- **Unified flow (#2632 research).** `gm games import <url> --dry-run/--apply/--resume`, `flow.ts`, `contracts/src/game-import.ts`, `/api/v1/admin/game-imports`, and the `gm-import-game` skill. **None of these exist on main.** #2705, #2706 and #2707 are open. #2632 prefers a **template-provisioned private repo with the original fetched as an `upstream` remote and verified ancestry** over a GitHub fork, because forks inherit the upstream network's visibility.
- **`/admin/import` (#2621, closed).** UI at `apps/web/src/routes/admin/AdminImport.tsx` on the existing registration-only `POST /api/v1/admin/games/import`.
- **`gm games register <slug> --repo its-everdred/<repo> --folder . --title … --checkout …`** stores the root as `githubPath:""` (2629.md §One repository per game). The rebind for Loki is #2721 (closed).
- **Standalone template (#2697, closed 12-14).** `packages/game-repo-template/src/repo.ts:84-200` `renderStandaloneTemplate(ctx)` emits:
  - `.github/{pull_request_template.md, workflows/ci.yml}`, `.gitignore`, `.aiur/{config.example, prompt.md.liquid}`, `AGENTS.md`, `RIGHTS.md`, `CREDITS.md`;
  - `assets.lock.json`, `gm.manifest.json`, `package.json`, `pnpm-lock.yaml`, `source.json`;
  - `design/design.json`, `index.html`, `scripts/{bump-core.sh, stage.ts}`, `src/{adapter.ts, main.ts}`, `tests/conformance.test.ts`;
  - `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `upstream/engine.ts`, plus `vendor/core/<sha>/…` tarballs and `vendor/core.json` via `pin.files`.
  - CI runs `pnpm install --frozen-lockfile`, `typecheck`, `build` and `test`, each of which first runs `stage`.
- **Upstream reference model.** **Vendored `upstream/` + `source.json`** = `{upstream:{repository, revision, path, license, files:{path: sha256}}, toolchain}`. `scripts/stage.ts` (`ShimStageV1`) refuses any pin outside `upstream/` and copies verified files to `generated/`. It has no submodule support and no fetch-at-build. **`assets.lock.json` entries must be `source:"blob"`** (`repo.ts:134-135`: "a standalone game records licensed assets as blob references"). The contract also allows `library` and `vendored` (`contracts/src/assets.ts:280`), but the template refuses them. Upstream game files pinned under `upstream/` are separate from `assets.lock.json`. That is the existing path for **assets that live in the game's own repo** (the LÖVE game's `game/` is 5.9 MB, 47 media files).
- **Core pins (#2696, closed).** `@gm/sdk`, `@ogm/contracts` and `ogm-shim-kit` are packed as exact `0.0.0-core.<sha12>` tarballs into `vendor/core/<sha>/` (`core-pin.ts:21-41`), bumped by `scripts/bump-core.sh` and `packages/core-release/src/{switch,standalone-lock,registry-release}.ts`. **Anything we add to `@gm/sdk` (a LÖVE preset) reaches the game repo through a normal core bump. No separate package is needed.**
- **"Upstream stays in its own repo and we add a thin adapter / PR it upstream".** Fork mode already means "upstream + our commits in a fork". `the private game fork` *is* a private fork, so adapter commits there can later go upstream to Adam as a PR. Two caveats:
  1. The standalone template assumes the **game is at repo root** with an `upstream/` snapshot. A fork keeps the upstream's own layout (`game/`, README). For a fork the adapter files would sit beside `game/` (`gm.manifest.json`, `src/`, `scripts/stage.ts`, `package.json`, `vendor/core`) and `source.json` would pin `game/**`. No current template profile does this. It is a small template variant (an "overlay" profile), or else use `--folder` registration.
  2. For a clean upstream PR, keep OGM-specific files out of `game/` and make the only upstream-facing change optional (e.g. an `if love.system.getOS()=='Web'` guard, if one is needed).

---

## 7. Existing LÖVE / love.js work

`grep -riE 'love\.js|love2d|löve|lovejs'` across OGM main and open-games main finds **nothing implementation-related**:
- `skills/gm-core/references/external-resources.md:437` (LOVE2D libs, reference-only);
- `docs/plans/2026-12-11-handheld-export/research/devices-firmware-runtime.md:126,138` (Lutro/PortMaster on handhelds);
- `docs/research/2026-12-01-game-export/report.md:59`.

No remote branch name matches love, love-game or lua (`git ls-remote origin | grep -iE …`). LÖVE is a greenfield family. The closest base is shim-emscripten (branch) plus the external storage/audio layer (main).

---

## 8. Summary of reuse vs new work for LÖVE

| Need | Reuse (exists) | New (L1 core, PR to OGM) | L2 (the LÖVE game repo) |
|---|---|---|---|
| Contract | `ShimAdapterV1`, `createShimHostV1`, `withShimManifestDefaults`, `ShimStageV1` (main) | none | config object |
| Bridge, startup hold, checkpoint, cloud save transport | `bootExternalGame` + `createExternalStorage({memfs})` (main, #2700) | extract shared V1↔External glue (dedupe jsloop and emscripten) | `save.memfs.root = love save dir`, `files = [the game's two save files]`, compat metadata |
| Emscripten lifecycle | `shim-emscripten` runtime, config, stage and tests (branch) | rebase; add `sdl:2` and a prebuilt/JS-only profile; classic-factory support; `.love` mount; IDBFS suppression | love.js release pin and sha, `game.love` pin |
| Input and controller | `ActionFrame` host input and gamepad (main), jsloop edge logic, branch key binding schema | SDL2 key injection (native) or a private-element `KeyboardEvent` injector | action → key map (arrows/WASD/Enter/Space), touch control layout |
| Audio | `openal.c` (branch); `createJsLoopAudio`/`createImportedAudio` (main); iPhone mirror handles BufferSource | context capture for prebuilt love.js | none |
| Pause | `emscripten_pause_main_loop` path (branch) | confirm love.js loop type; latch during boot | suppress the native pause and quit menu if any (`love.focus`, Escape handling at (game source) |
| Viewport | branch resize and DPR wrap; jsloop `fitCanvases` | prebuilt-path canvas fit | presentation, minLogical 480×270 |
| Conformance | `registerShimConformance` / `ogm-shim-kit` | CC0 `.love` fixture + session wrapper | `tests/conformance.test.ts` on the real game |
| Repo shape | standalone template, core pin, `gm games register` | template "fork overlay" profile (game not at root) | the files in §6 |
| Assets | `upstream/` pins via `source.json` (in-repo bytes); `blob` lock entries for host-stored | decide policy for external repo-hosted assets beyond a size threshold | `game.love` built from `game/` at stage time |
