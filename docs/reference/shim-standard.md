# Packaged shim standard

`@gm/sdk/shim-core` provides the browser-side V1 contract for imported engines. Family shims implement the engine-specific lifecycle. Game repositories supply engine and content pins, title and layouts, controls, native patch points, and the save format and migration rules. [Approved research](https://github.com/its-everdred/open-game-maker/blob/56ab84f870daa9abc1d566bd1ce932b8fd03221a/docs/research/2629.md#shim-abi-and-ownership)

## Adapter and runtime

`ShimAdapterV1<Config, Save, Capabilities>` carries a family identifier, `protocolVersion: 1`, and explicit `input`, `audio`, and `saves` capability flags. `configureManifest(manifest, config)` returns the `GameManifest` used by SDK boot. `boot(config, host)` returns the `ShimRuntimeV1` immediately or asynchronously. Call `withShimManifestDefaults` to add action, touch-control and keyboard defaults. The shim's action IDs and kinds stay stable. The game supplies its control labels, presentation and keyboard overrides.

`ShimRuntimeV1` provides `setPaused(paused)` and `dispose()` in every family. Declaring input enables `dispatchInput(frame)` for an existing OGM `ActionFrame`. Declaring audio enables `setVolume(settings)` with the host's `PlayerSettings`, including mute and volume. Declaring saves enables `captureSave()` with a versioned `SaveData<Save>` value or promise. Use explicit `false` capability flags for unsupported hooks. The interface defaults to all three capabilities.

Use the host's single pause and resume lifecycle. Pause native simulation and audio, release held controls on blur, pause and disposal, and reset elapsed-frame accounting before resuming. Route the registered host input to the family once. Suppress native polling and menus at their documented patch points. For a family-specific resume action such as GBA START, use the existing host menu resume boundary. Report unsupported WASM requirements through the SDK `wasmRuntime` preflight before starting the engine. [mGBA reference](shim-mgba.md)

## Host startup, restore and the first frame

`createShimHostV1(runtime, options)` wraps an existing headless SDK runtime before starting the engine. It exposes the negotiated capabilities, viewport and safe insets, `settings.onChange`, and `onInput`. The viewport, settings and input subscriptions are scoped to this instance. Call its `dispose()` with the family runtime teardown to release registrations and the pending restore wait.

1. SDK boot attaches the transport, applies `startupHold` from `hello`, and sends the bridge `ready` envelope. The host can then supply `save.restore` and release the startup hold.
2. The adapter consumes `host.startupRestore` when available. `{ kind: 'available', save }` supplies a loaded `SaveData`. `{ kind: 'pending', wait }` supplies a promise with the host's configured timeout. `undefined` is an explicit no-save result from the host. The family applies compatible saved state before the engine reads it. A deadline rejects with `TimeoutError`. By default, keep startup held on that failure and use the host's restore recovery flow. The mGBA family retains its existing bounded-wait behavior: it can call the optional `releaseHold` after its deadline, then use `late` to apply a later save with a paused reload. Host disposal rejects a pending wait with `AbortError`, ending the startup path.
3. Call `loadProgress` during startup. When the engine renders its first actual frame, call `host.ready()`. The helper signals `gm-frame-ready` for the existing SDK to report `load.frame`, then sends the ready progress and `load.done` using the supplied `loadReport()` callback. Completion is sent once and requires a successful startup restore result, unless a family explicitly released its hold as described above.

## Shared browser helpers

`fitFrame(view, touch, screen, controls, options)` returns a safe-area rectangle. It aspect-fits freely by default;
set `integerScale: true` for the existing mGBA device-pixel fit. It reserves room for host touch controls when requested.
`observeFirstFrame` reports a visible, non-uniform WebGL frame and returns a cleanup function. It watches the draw calls
and, in WebGL 2, `blitFramebuffer` to the canvas, for an engine that draws off screen and copies the finished picture.

`createKeyInput(bindings, clock, page, target?)` delivers synthetic host-action edges to a private target, or to the
supplied target. It releases held keys on pause, blur and disposal; a held action must be released before it can fire
again. Keypad arrow codes are normalized to the corresponding arrow codes. The adapter must separately mask the
game's physical input when it supplies a target. To resolve physical keypad arrows before host-action lookup, set an
external adapter's `input.keyboardAlias` to `alternateKeyCode`; explicit bindings take precedence over aliases, including
after player remapping.

`createAudioContextController(page, makeContext?)` controls game-owned contexts through a master gain. Use `context()`
for the injected factory, or `register(context)` after a wrapped game constructor creates a context. Route the game's
connections to `destination(context)` so volume and mute apply; forward host settings and pause, and dispose the
controller with the frame. Registered contexts route `resume()` through the controller until disposal. Resume remains
gated by activation or the host's audio mirror and cannot resume the context while the host is paused. Call
`hostPress()` when the host passes on a press, so that sound also starts for a player who only uses the host's buttons
or a controller; the browser still decides. It also brings back sound that a call or the system stopped without a pause,
so a shim need not ask the context itself. Once the sound has started, it leaves a context that the game suspended alone;
the game or a press in the frame resumes that one.

For glue that calls `new AudioContext()` itself, use `capturePrebuiltAudio(page, hosted?)`. It wraps the page's
`AudioContext` and `webkitAudioContext` until `dispose()`, so each context the glue makes is registered with a controller
and plays through its master gain. Call it before the glue runs. It returns `hostPress()`, `setPaused(paused)`,
`setVolume(settings)` and `dispose()`. Synthetic key, touch and mouse events on the `hosted` targets count as host
presses.

## Audio worklets and sound an engine mixes itself

`audioWorklet.addModule()` follows the frame's `script-src`, and the two kinds of frame allow different addresses:

| Frame                                                      | From a `blob:` address | From a file of the game |
| ---------------------------------------------------------- | ---------------------- | ----------------------- |
| Draft or preview without an origin (`script-src blob:`)    | loads in Chromium      | refused                 |
| Published game on its own origin (`script-src 'self'`)     | refused                | loads in Chromium       |

WebKit is reported to refuse a worklet from a blob in a frame without an origin (#4186); this was not tested here. So do
not depend on a worklet: when `addModule()` rejects, go on without it. Do not ask for a wider page policy.

With the host's audio mirror (`window.__ogmAudioOutput`, iPhone and iPad), the output of a worklet, a script processor or
`createMediaElementSource` is not heard, even if it loads. Only nodes the mirror can rebuild are, such as buffer sources,
gains and oscillators. For an engine that mixes its own sound, take the mixed samples in the staged build and give them to
`createImportedAudio` from `@gm/sdk/audio` as a `pcm` producer: `read(frames)` returns the next block, and the SDK plays it
as short buffers that the mirror carries across.

## Input and state options

`createExternalShim` takes these options. Each may be left out, and then nothing changes.

- `types(event)` says whether a key press is text the game asked for, so the key does not act for the host too.
- `state()` returns what tests read as the game's state. Only a test build asks for it.
- `receiveTouch(contact)` gets each finger on the game, as `start`, `move`, `end` or `cancel` with a position from 0 to 1.
  It starts once the engine runs, needs a host that sends touch contacts, and does nothing on any other. A pause lifts
  every finger. Do not also call `connectExternalPointer` with `receiveTouch`, or each finger arrives twice.
- `passSource: true` gives each frame the device its action came from: `touch`, `keyboard`, `gamepad` or `pointer`. A
  release names the device that pressed. Without the option every frame says `gamepad`, as before. Presses from two devices
  in the same step are merged, so they share one name. An adapter made without the shim gets the device as the third
  argument of its bindings.

## Save files in MEMFS

`ExternalStorageConfig.memfs` takes `{ root, files }` with a fixed list, or `{ root, exclude }` for an engine that names
its own files. `exclude` is required there and may be empty. It holds paths relative to `root`; a folder leaves out
everything in it. Every other file below `root` is saved.

```ts
memfs: { root: '/home/web_user/game', exclude: ['logs', 'cache/shaders'] },
```

- The filesystem passed to `attachMemfs` needs `readdir`, as Emscripten's `FS` has.
- A restore makes the folder match the save: a file the save does not have is deleted. Excluded paths are not touched.
  Empty folders are not saved.
- Keep files the game ships outside `root` or in `exclude`: a save made before such a file existed removes it.
- A restore is refused, and changes nothing, when the save has a file where the game now has a folder of that name.
- A symlink, or a name a save cannot carry (such as `a:b`), stops the capture with the path in the error. Exclude it.
- The byte and entry limits of the config hold for the whole folder.
- A save with a file that is excluded now is refused. Raise `saveSchemaVersion` when `exclude` grows over saved files.
- The Emscripten family's own config still takes `files` only.

## Checking a game with `gm-sdk check`

`gm-sdk check <dir>` builds the game with Vite, or takes a finished folder as it is. A finished folder has `index.html`
and a `manifest.json` with the `external-game` capability, and no `src/game.ts`. An imported game's `gm.manifest.json`
still means a Vite build.

```sh
gm-sdk check dist/test --published dist/published
```

- The first folder must be a test build, because most checks ask the game questions that a published build refuses.
- `--published` names the published build of the same game, with the same manifest `id`. Without it, C8 stays
  unchecked. The private import asks for C8, so it needs both.
- Files are copied into the report folder and served with the games host's headers. Nothing is built.

An imported game may now declare `saves`, in a Vite build or a finished folder. It saves through `storage` or through its
own `ExternalSavePort` (`save`), whose `data` is JSON or the bytes of `packImportedSave`. C3 lets the game run, pauses
it, and gives the save it wrote to a fresh frame; C4 does the same with a previous save. Both prove that the game
accepts the save without an error, not that it shows the right state. Compare that with
`registerShimConformance`. In the report's `save.json`, the bytes stand as `{ "$bytes": "<base64>" }`.

Publishing a finished folder without a Vite build is not part of this.

## Node staging

Import `ShimStageV1<Config>` from `@gm/sdk/shim-core/stage` in staging code. Its `stage(config, pins)` receives the expected upstream version and root-relative paths with SHA-256 hashes. Its result records the upstream version and output paths and hashes. The family stage implementation verifies containment, exact versions and hashes, and any required native patch anchors before exposing build output. Browser shims import their runtime contract from `@gm/sdk/shim-core`. [mGBA staging example](shim-mgba.md#what-a-game-supplies)

The same Node entry exports `replaceOnce` for an exact unique anchor and `replaceAnchors` for an ordered section.
Both reject missing or duplicate boundaries; `replaceAnchors` preserves the end boundary.

## Compatibility and version policy

The shim ABI and family contracts follow semantic versioning. Add optional behavior within the same major and preserve readers for older manifests and saves. Use a new major with an explicit migration and tests for required input changes, incompatible lifecycle behavior, or changed saved bytes. Games pin the exact immutable SDK release providing the shim, using the core release and its dependency lock. Game data versions and published game release IDs remain separate from the shim protocol version.
