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

## V1 adapter

`mgbaAdapter` implements `ShimAdapterV1` with input, audio and saves. The existing `bootMgba`, `withGbaKeypad`,
`createMgbaModule` and staging entries remain available. The V1 path is experimental until the Executor verifies a
real ROM and the downstream game adopts it (open-games #1358).

Stage with `shimV1: true` to add the checked prebuilt lifecycle and host-input hooks to the pinned core. Use a
`<canvas id="game"></canvas>` and describe the staged files with a prebuilt profile:

```ts
import { bootExternalGame } from '@gm/sdk/external';
import { createMgbaGameAdapter, mgbaAdapter, type MgbaV1Config } from '@gm/sdk/shim-mgba';

const config: MgbaV1Config = {
  romPath: '/game.gba',
  prebuilt: {
    version: 1,
    sourceRevision: sourceCommit, // the game's 40-character source revision
    artifactSha256: coreDigest, // the pinned core's 64-character SHA-256
    mount: 'runtime',
    stage: { sourceDir: 'runtime-source', publicDir: 'public' },
    canvasId: 'game',
    viewport: { width: 240, height: 160 },
    audio: 'openal',
    input: {},
    runtime: {
      kind: 'prebuilt',
      glue: 'data/cores/mgba_libretro.js',
      wasm: 'data/cores/mgba_libretro.wasm',
      factoryGlobal: 'EJS_Runtime',
      patches: [],
      pause: 'pauseMainLoop',
      saveRoot: '/data/saves/mGBA',
      payloads: [{ path: '/game.gba', file: 'game.gba' }],
    },
  },
};
const manifest = mgbaAdapter.configureManifest(rawManifest, config);
void bootExternalGame({ manifest, adapter: createMgbaGameAdapter(config, manifest), build: __GM_BUILD__ });
```

The `stage` fields describe the game's source and output directories; `stageMgbaRuntime` still owns staging and checks
the lockfile digests and EmulatorJS 4.2.3 patch anchors. Set `canvasSizing: 'css-dpr'` for the known core handler as
before. The V1 profile uses the staged ROM and core in `public/runtime`; it does not need the EmulatorJS launcher.
`romPath` must be a single `.gba`, `.gbc` or `.gb` filename at the MEMFS root.

A game with an SRAM editor can keep its existing editor configuration as the third argument:
`createMgbaGameAdapter(config, manifest, editorConfig)`. The
editor and V1 runtime then share the same SRAM store, panels, actions and rollback snapshots.

With a direct V1 host, `restoreWaitMs` bounds the pending save wait and a compatible host can deliver a late save.
In the hosted path the app holds startup while its own asynchronous save lookup runs; the shim reports the unchanged
waiting phase until the hold ends. Test builds expose the versioned SRAM in an `__ogmExternalSave` snapshot so the
shared L1 and save-round-trip checks can distinguish an empty save from an unavailable probe.

| Capability | V1 behavior and evidence |
| --- | --- |
| Input and pause | Host actions use the existing GBA keypad mapping; START opens the host menu and pulses the ROM after it closes. Synthetic conformance and the hosted START test pass. Real-device input and pause remain for open-games #1358. |
| Audio and viewport | The prebuilt audio gate follows host mute, volume and pause; the GBA fit keeps whole-device-pixel scaling and touch clearance. Synthetic conformance covers the audio gate; real audio and frame pacing remain for open-games #1358. |
| Startup and first frame | Startup waits a bounded time for SRAM before main, reports progress and waits for a visible frame. A save arriving after the wait is applied with a paused reload. The shared conformance fixture covers the ordering; a real-frame check remains for open-games #1358. |
| Saves | Version-1 base64 SRAM or null remains the host save format and namespace. Restores are bounded to 128 KiB, and in-game SRAM is flushed before capture. Synthetic restore, rejection and round-trip checks pass; real-ROM save and reload remain for open-games #1358. |
| Staging and teardown | Pinned version and glue anchors are checked; synthetic conformance rejects an invalid version before output and verifies cleanup. Real core teardown remains for open-games #1358. |

The synthetic checks do not establish native game compatibility. The Executor verifies first frame, host-owned input,
START after menu close, pause and audio, SRAM capture and late restore, viewport fit and cleanup using an authorized
game on the real host before migrating its consumer.
The direct synthetic conformance fixture stubs the host and native-reader boundaries for `input.once` and
`pause.owned`; its zero native-event counts are not native-core evidence. The separate hosted START test and patched
keyboard-handler test cover those paths synthetically. Real keyboard, Escape and controller checks remain in #1358.

## What the shim guarantees

- **Lifecycle:** host pause and resume pause the emulator and its audio; the first frame gates `ready` and `load.done`.
- **Input:** the host is the only controller layer. `withGbaKeypad` declares the ten keypad actions plus a `move`
  stick, mGBA's default keys, a `gameplay` d-pad set and a `menu` set (confirm and back icons); what the game declares
  wins. Held actions become libretro button edges for seat 0; the stick folds into the eight-way pad. START opens the
  OGM pause first, and closing it passes a START pulse to the ROM. The pulse releases after six simulation steps,
  including idle steps.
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
- **Runtime:** the shim declares Emscripten and WebGL, checks those requirements in the game frame before fetching the
  emulator, and reports bounded startup progress until the first frame. A recognized allocation failure reports a
  terminal memory error. Closing the frame releases its workers and audio with the document.

## WebAssembly requirements

Other SDK games can declare `wasmRuntime` in their manifest, for example:

```json
{ "wasmRuntime": { "family": "emscripten", "features": ["simd", "bulk-memory"], "threads": false, "webgl2": true } }
```

`family` is `wasm`, `emscripten` or `teavm`. Play checks known requirements from available snapshot metadata before
mounting the frame. The SDK checks again inside the frame before mounting the game. A threaded build needs
`crossOriginIsolated`, `SharedArrayBuffer` and WebAssembly atomics in that frame. `webgl` accepts a WebGL 1 or 2
context. `webgl2` requires WebGL 2. When the app has no snapshot metadata, the SDK checks the runtime after the entry
module loads. Keep engine imports and downloads behind that check.

See the [Emscripten artifact recipe](external-game-import.md#emscripten-browser-artifacts) for the worker and isolation
requirements of other ports. Additional WASM features must be added to the contract and probe before a build can
declare them.

## Reproduce the mGBA proof artifacts

House of Loki uses the single-thread legacy build in `@emulatorjs/core-mgba@4.2.3`. On the game host, acquire that
package with the registry client. Its tarball integrity is
`sha512-daiHzZQKEr+P9fra7j5YoEAXiyYUEtBhFQ8EAV/SeCtrkvqtayU7GQ9LYgoSgzkKSwsbNSskApqGuA9EGARYPA==`.
Extract `package/mgba-legacy-wasm.data` from the tarball and unpack the JS, WASM and licence with `bsdtar` or 7-Zip.
The SHA-256 values for the unmodified files are pinned in House of Loki's asset lock.

| File | SHA-256 |
| --- | --- |
| `mgba-legacy-wasm.data` | `e300d2f368c82bf61d77c972c36e367cf16408ec3d50beede080337519a3d696` |
| `mgba_libretro.js` | `49b04979ccd22b373dfbe6f5d4bbfdba823aa7253367d712c13b18b12fe0bc27` |
| `mgba_libretro.wasm` | `b2e6b29c75f3e2936d01c94d6b2e50726f662ba38873ce17f80d9398eba8bca9` |

Keep the port's report and licence beside the files and use `stageMgbaRuntime` from a game fork to apply the checked
host patches. The upstream report pins the published binary by release and digest. It records neither the exact
compiler nor the source revisions used for that release. The ROM stays in its authorized game asset store.

## Version policy

The shim ships inside `@gm/sdk` and versions with the core release a game vendors (`vendor/core/<sha>`). A change that
breaks a game's config is a breaking SDK change: bump every game that uses the shim in the same core bump.
`stageMgbaRuntime` refuses any EmulatorJS version other than `EMULATORJS_VERSION`, and every EmulatorJS patch checks
its anchor and fails the build on an unexpected file, so an upgrade is a deliberate shim change.
