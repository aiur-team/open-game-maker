# Emscripten and SDL3 shim

Use `@gm/sdk/shim-emscripten` for an asset-pinned Emscripten game with one canvas and a main-thread loop. The game's entry point and content stay in its standalone game repository. The SDK supplies the hosted lifecycle for either the native bridge or a prebuilt classic-script factory. [Packaged shim standard](shim-standard.md) · [Pinned Emscripten research](https://github.com/its-everdred/open-game-maker/blob/213718f42af2f85135f2ef697c5abe135e118af1/docs/research/2631.md#emscripten-and-sdl)

## Build and stage a game

1. Build with the pinned Emscripten 5.0.4 SDK and its bundled SDL3 port. Native compatibility with that port is not yet verified; complete the proof gates below before relying on it. Include `toolchain.cmake` from `emscriptenNativeDir`, exported by the Node-only `@gm/sdk/shim-emscripten/stage` entry. Call `ogm_emscripten_sdl(target sdl3)` or `ogm_emscripten_sdl(target openal)` after creating the CMake target. Use the single-thread build profile and one native canvas. The profile disables dynamic JS execution and WASM workers. The OpenAL profile owns one playback context.
2. Emit the modular `.mjs` factory and matching `.wasm` and optional `.data` in `stage.sourceDir`. The loader must use the configured sidecar names. Keep preload content local and omit the original HTML shell and persistent browser file system. Include notices and corresponding source with the standalone game's provenance.
3. Put the source commit in `sourceRevision` and hash the file bytes with SHA-256. Pass source-directory-relative artifact names and hashes to `emscriptenArtifactDigest`, with paths relative to `stage.sourceDir`. Pass the same files to `emscriptenStage.stage(config, pins)`, with `pins.inputs[].path` relative to the game repository root. Run the stage from that root. It verifies and records the staged bytes before exposing them at `stage.publicDir/mount`. Use a fresh output directory for changed artifacts.
4. Call `emscriptenAdapter.configureManifest(manifest, config)` before SDK boot. The shim declares action IDs, kinds, and its WebAssembly preflight; the game supplies its keyboard defaults and host control layouts. Add the configured canvas to the game page. Keep the game entry at the root of the served build so `mount` resolves under its preview, draft, or published path.
5. Pass the configured manifest to both `bootExternalGame` from `@gm/sdk/external` and `createEmscriptenGameAdapter(config, configuredManifest)`. This provides the hosted input clock and lifecycle for games with or without saves. For host-backed saves, the SDK owns the save transport and attaches its validated storage to the loaded Emscripten MEMFS before main. In native code, include `bridge.h` and call `ogm_emscripten_checkpoint()` after flushing and closing the configured save files.

For example, this is a configuration for the SDL fixture. The two digests come from the fixture source commit and the compiled file inventory. The engine compatibility value describes the expected bundled port; verify the actual compiler and port before recording it in a save.

```ts
import type { EmscriptenConfigV1 } from '@gm/sdk/shim-emscripten';

export function fixtureConfig(sourceRevision: string, artifactSha256: string): EmscriptenConfigV1 {
  return {
    version: 1,
    sourceRevision,
    artifactSha256,
    files: {
      factory: 'ogm-sdl-fixture.mjs',
      wasm: 'ogm-sdl-fixture.wasm',
      data: 'ogm-sdl-fixture.data',
    },
    mount: 'runtime/sdl',
    stage: { sourceDir: 'compiled', publicDir: 'public' },
    canvasId: 'game',
    viewport: { width: 320, height: 180 },
    audio: 'sdl3',
    input: {
      jump: { kind: 'key', scancode: 44, keycode: 32 },
      confirm: { kind: 'pad-button', button: 0 },
      move: { kind: 'pad-stick', xAxis: 0, yAxis: 1 },
    },
    save: {
      saveSchemaVersion: 1,
      compatibility: {
        upstream: sourceRevision,
        engine: 'emscripten-5.0.4-sdl3-3.2.30',
        game: 'ogm-sdl-fixture',
        mods: [],
        shim: 'emscripten-v1',
        format: 'sdl-fixture-checkpoint-v1',
        namespace: 'ogm-sdl-fixture',
      },
      memfs: { root: '/ogm-save', files: ['checkpoint.dat'] },
    },
  };
}
```

SDL key bindings inject event edges. A title that reads `SDL_GetKeyboardState` instead of polling the SDL event queue needs a separate profile. The bridge hides SDL's browser keyboard and physical gamepad inputs. The host reserves Escape and Start. Configure virtual buttons and stick axes only for games that open their SDL gamepad device. The shim expects player seat zero.

If the standalone bootstrap uses classic Zod contract validators, set `z.config({ jitless: true })` before dynamically importing the game boot module. This prevents a code-generation probe under the draft CSP.

## Prebuilt classic-script profile

For a prebuilt runtime, omit `files` and set `runtime.kind` to `prebuilt`. Set `glue` and `wasm` to their paths under
`stage.sourceDir`, `factoryGlobal` to the classic script's global factory, and `payloads` to the staged input files
and their absolute MEMFS destinations. `saveRoot` must match `save.memfs.root` when saves are enabled. Declare each
keyboard action as `{ kind: 'key', code: 'Space', key: ' ', keyCode: 32 }` using the engine's intended key, or a stick
as `{ kind: 'stick', up, down, left, right }` with one such key per direction. An action may press the engine's Escape;
the physical Escape stays with the host pause. The other common fields, pinning, manifest setup and external boot are
the same as above.
Use `EmscriptenPrebuiltConfigV1` for a prebuilt configuration or `EmscriptenRuntimeConfigV1` and
`emscriptenRuntimeConfigV1Schema` for either profile. The existing `EmscriptenConfigV1` and
`emscriptenConfigV1Schema` retain their native-bridge contract.

For example, the profile-specific fields can be:

```ts
runtime: {
  kind: 'prebuilt',
  glue: 'engine.js',
  wasm: 'engine.wasm',
  factoryGlobal: 'Engine',
  patches: [{ anchor: 'original hook', replacement: 'updated hook', what: 'engine hook' }],
  pause: 'pauseMainLoop',
  saveRoot: '/game-saves',
  payloads: [{ path: '/game.data', file: 'game.data' }],
},
```

The factory must accept Emscripten `preRun`, `locateFile`, `onRuntimeInitialized` and `onAbort` options. By `preRun`
it must expose `FS`, `addRunDependency`, `removeRunDependency`, and the selected pause and resume methods: either
`pauseMainLoop`/`resumeMainLoop` or `Browser.mainLoop.pause`/`resume`. It must also expose
`ogmResetFrameTime()` so the shim can reset the game-specific clock before resuming; the runtime's scheduler resume
alone does not guarantee this. Its `ogmDispose()` hook must release engine resources at teardown. A preset must add
the needed exports through its declared stage patches. The factory must recheck run dependencies after `preRun` before
starting main, invoke `onRuntimeInitialized` before its result resolves, and return or resolve to the same `Module`
object passed to `preRun`. Do not set an upstream `setStatus` callback that defers main after the startup dependency
check.

The loader maps only declared files, loads the classic script through the frame transport, fetches payloads, and
attaches restored storage before main. The input target is passed as `ogmKeyboardTarget` and its selector as
`ogmKeyboardElement`; the preset must resolve that selector to the target and route the engine's keyboard listener
there. The target is not in the document, where page listeners would take host keys for a physical keyboard. Physical
gamepad polling and connection events are masked while the session runs. New Web Audio contexts use the shared volume
and pause controller. Declared save files
are checkpointed after writes, closes, renames or deletions and on page hide or backgrounding. Stage patches are
applied after input pin verification; the stage inventory reports the patched output digest. Missing or repeated
anchors fail before the output is published.

The first-frame observer currently requires a visible, non-uniform WebGL draw on the configured canvas. A prebuilt
runtime that only renders to Canvas 2D or displays a static frame needs an additional supported observation path.
The LÖVE preset and its upstream-specific patches are separate work; the generic fixture does not prove a real LÖVE
game or its audio behavior.

## Synthetic proof

Build the original fixture from a writable playground with the pinned Emscripten toolchain available. Set `OGM_SDK_SOURCE` to the SDK package source root. The fixture generates its own shapes and tone and preloads the short `seed.txt` file. It has no upstream game assets.

```sh
emcmake cmake -S "$OGM_SDK_SOURCE/src/shim-emscripten/fixture" -B compiled
cmake --build compiled
```

GM Verify's browser lane runs the opaque adapter scenarios with this command.

```sh
pnpm --filter @ogm/gm-verify exec vitest run --config vitest.browser.config.ts test/shim-emscripten.browser.test.ts
```

The prebuilt profile also has a synthetic test inside the real games-host frame runtime and production CSP:

```sh
GM_VERIFY_SOFTWARE_GL=1 pnpm --filter @ogm/gm-verify exec vitest run --config vitest.browser.config.ts test/shim-emscripten-prebuilt.browser.test.ts
```

This test stages an original WASM counter and a synthetic factory, then uses the actual SDK bridge in a sandboxed frame. It measures host actions, first render, WebAudio submissions, staged-file rejection and binary MEMFS capture and startup restore. The native C fixture adds the SDL and OpenAL proof on the Emscripten host.

For the compiled SDL profile, load its staged factory and sidecars using the same host and SDK paths. Register a session with `registerShimConformance` and point the game observation methods at `globalThis.ogmSdlFixture`. Use `draws()`, `audioTicks()` and the control edge counts for engine progress and input. Read the initial checkpoint through `restoredByte(position)` after a host restore into a fresh frame, and use the existing binary save bridge for the capture and reopen hooks. Give the compiled engine real frame opportunities to measure the native pause.

Record `draws()` before and after a five-second host pause. Send one Space down/up and one virtual South down/up, and record the key and pad counts. Set left X to `0.5`, hold it across two frames, and check `padAxis()` returns `16384` until release. `physicalDevices()` should read zero even when Chromium exposes a connected pad. Compare `gain()` to `0.35` with float tolerance, then mute and compare it to zero. Read the bytes of `/fixture-seed.txt` using `vfsByte(position)`. The Space press also writes the literal bytes `sdl3-closed-checkpoint-v1\n` and notifies the host. A fresh draft reports those bytes via `restoredByte(position)`, copied at the very start of native main. Check one host ready message and the canvas at 390 × 844 and 844 × 390, with a backing DPR of at most 2. Run the frame under the real draft CSP and capture requests and CSP events.

## Remaining proof gates for #2703

Run the native fixture in the [shared conformance kit](https://github.com/its-everdred/open-game-maker/issues/2694). Use a signed-in draft frame and the [shared save backend](https://github.com/its-everdred/open-game-maker/issues/2700) to measure the actual host-saved bytes and reset the draft for the restore check. Verify zero native browser persistence calls.

Use the separate authorized sandbox for [the pinned SuperTux integration](https://github.com/its-everdred/open-game-maker/blob/213718f42af2f85135f2ef697c5abe135e118af1/docs/research/2631.md#supertux-proof-configuration). Rebuild its target without the upstream shell or IDBFS flags. Verify the exact first-world data and corresponding-source notice inventory, OpenAL interruption and teardown, and the original title and first-world input in a draft frame. Record the compiler, SDL, SDK and game pins, file digests and actual signed-in conformance output in the proof receipt. A physical phone audio check remains separate from Chromium results.
