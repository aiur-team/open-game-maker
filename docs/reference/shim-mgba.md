# mGBA shim (`@gm/sdk/shim-mgba`)

A packaged adapter that runs a Game Boy Advance ROM inside OGM on EmulatorJS's mGBA core. It was extracted from the
House of Loki adapter (open-games #1270) so the next GBA game supplies a config file, not a copy of the adapter
(core #1855; Kevin 2026-12-03: shims are packaged and versioned in core, each external game lives in its own repo).

## What a game supplies

| Part | Where |
| --- | --- |
| `gm.manifest.json` with title, loading art, `presentation`, `playArea` | the game |
| Button labels and icons for its own `gameplay` set (optional) | `inputs.controls.gameplay` in the manifest |
| The ROM and the pinned mGBA core (`mgba_libretro.js`, `.wasm`) as `source: "blob"` entries in `assets.lock.json` | the game, staged by `stageMgbaRuntime` |
| The core's build report and licence | the game's `runtime-metadata/` |
| Editor controls on the ROM's battery save (optional): `designSchema`, `controls`, `panels`, `applyDesign`, `editorAction` | `MgbaGameConfig` |
| `@emulatorjs/emulatorjs` at `EMULATORJS_VERSION` (4.2.3) | the game's `package.json` |

A page with `<div id="game"></div>` and this entry is a whole game:

```ts
import { bootMgba, withGbaKeypad } from '@gm/sdk/shim-mgba';
import raw from '../gm.manifest.json' with { type: 'json' };

void bootMgba({ build: __GM_BUILD__, manifest: withGbaKeypad(raw as GameManifest) });
```

and the build stages the runtime first (`node scripts/stage.mjs`):

```js
import { stageMgbaRuntime } from '@gm/sdk/shim-mgba/stage';

await stageMgbaRuntime({
  gameDir: fileURLToPath(new URL('../', import.meta.url)),
  blobs: { root: process.env.OGM_BLOB_ROOT, ids: ['t3:<slug>/rom', 't3:<slug>/mgba-js', 't3:<slug>/mgba-wasm'] },
  canvasSizing: 'css-dpr', // only for a core with the checked mGBA canvas handler
  coreReport: 'runtime-metadata/mgba.json',
  coreLicense: 'runtime-metadata/mgba-license.txt',
});
```

## What the shim guarantees

- **Lifecycle:** host pause and resume pause the emulator and its audio; the first frame gates `ready` and `load.done`.
- **Input:** the host is the only controller layer. `withGbaKeypad` declares the ten keypad actions plus a `move`
  stick, mGBA's default keys, a `gameplay` d-pad set and a `menu` set (confirm and back icons); what the game declares
  wins. Held actions become libretro button edges for seat 0; the stick folds into the eight-way pad. START opens the
  OGM pause first, and closing it passes START to the ROM.
- **Settings:** OGM mute and volume drive the emulator volume.
- **Saves:** battery SRAM is the OGM save (`saveSchemaVersion` 1, base64 bytes or null). A restored save is written
  before the ROM boots (the start waits up to `RESTORE_WAIT_MS` for the host's restore); a ROM save is noticed within
  `SRAM_POLL_MS` or on pause and checkpointed at once. The browser's IndexedDB is never used.
- **Editor:** a save observed while reading the panels or taking a design rollback snapshot remains available for
  checkpointing. The shim reannounces panels during the startup hold and on resume. A game can call
  `context.reannouncePanels?.()` after a live control change to show its current value without forcing a save.
- **Playback speed:** a game with a speed setting can supply `onPlaybackStarted` to acquire the emulator's
  fast-forward controls and reapply its selected speed after startup or a save restart.
- **Viewport:** scaling in whole device pixels inside the host's safe area, with a row kept clear for touch controls on
  a coarse pointer. In landscape it can use the space between the resting sticks and above the shorter action row
  when that gives a larger picture and all declared control sets use compatible stick or d-pad layouts. Other layouts
  keep the conservative fit. A viewport too small for the native framebuffer shrinks it uniformly. The mGBA canvas
  uses pixelated compositing. Opt in to `canvasSizing: 'css-dpr'` for the known mGBA canvas handler to render at the
  display's device-pixel resolution; staging rejects a different handler instead of guessing. Without this option,
  the supplied core's resize behavior is unchanged.
- **Hosting:** the staged EmulatorJS needs no `blob:` scripts or `eval` (host CSP), polls no keyboard, gamepad or
  update server, and hides its own menu bar, pad and start button.
- **Runtime:** the shim declares a single-thread Emscripten runtime requiring WebGL, and checks those features in the
  game frame before fetching the emulator. Closing the frame releases its workers and audio with the document.

## WebAssembly requirements

Other SDK games can declare `wasmRuntime` in their manifest, for example:

```json
{ "wasmRuntime": { "family": "emscripten", "features": ["simd", "bulk-memory"], "threads": false, "webgl2": true } }
```

`family` is `wasm`, `emscripten` or `teavm`. The SDK checks the declared features before mounting the game, in the
frame where it will run. A threaded build also needs `crossOriginIsolated`, `SharedArrayBuffer` and WebAssembly
atomics in that frame; current OGM hosting does not promise them. `webgl` accepts a WebGL 1 or 2 context; `webgl2`
requires WebGL 2. An unsupported runtime reports a player-facing refusal. This check runs after the entry module
loads; static imports or fetches in that module run before the check.

Draft and preview frames have opaque origins, where ordinary same-origin worker URLs may fail. Emscripten offers a
cross-origin worker build option (`-sCROSS_ORIGIN`); its behavior under the real OGM CSP needs verification for each
port. This declaration is checked in the frame, not before the frame document itself loads. Additional WASM features
must be added to the contract and probe before a build can declare them.

## Version policy

The shim ships inside `@gm/sdk` and versions with the core release a game vendors (`vendor/core/<sha>`). A change that
breaks a game's config is a breaking SDK change: bump every game that uses the shim in the same core bump.
`stageMgbaRuntime` refuses any EmulatorJS version other than `EMULATORJS_VERSION`, and every EmulatorJS patch checks
its anchor and fails the build on an unexpected file, so an upgrade is a deliberate shim change.
