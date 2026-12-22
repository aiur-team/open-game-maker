# LÖVE 11.5 preset

The LÖVE preset packages a pinned game directory for the shared Emscripten prebuilt runtime. The original game files are
not edited. The core supplies the single-threaded compat build of `Davidobot/love.js` at
`c4f04e185033a7c9fbefa9be3bec88c41a90421b`; its original glue and WebAssembly SHA-256 hashes are respectively
`86a993add89e4b62af875995ad954f39a23725f3f48553a1618b520738b228a0` and
`8e955d3ca1db20c2c3509313c0093cf81826fc391f509194f85562ac57c601fa`. Staging verifies these bytes before applying
patches. The unmodified glue is stored as gzip; its hash above is for the decompressed bytes. The upstream MIT licence
is beside the vendored runtime.

## Stage and boot

Run `stageLove(config, pins)` from the game repository root, using `@gm/sdk/shim-emscripten/love`. `LoveConfigV1`
contains the game revision and relative `gameDir`, a portable `identity`, declared `saveFiles`, action-to-key `keys`,
optional `textInput` settings, `canvasId`, `viewport`, `mount`, and `publicDir`. `pins.upstreamVersion` must be the
game revision; `pins.inputs` must name and hash every regular file below `gameDir`. Symlinks, extra or missing files,
reserved boot names, overlapping input/output directories, and archives above the prebuilt payload limit are rejected.
The optional `saveCompatibility` identifies the save format independently of the source revision; it defaults to the
game identity. Change it only when old saves are incompatible.

```ts
import { stageLove } from '@gm/sdk/shim-emscripten/love';

const staged = await stageLove(loveConfig, gamePins);
// Store staged.config with the game build and record staged.outputs as its output inventory.
```

The generated `game.love` uses sorted names, stored ZIP entries and a fixed timestamp. Its root `main.lua` and
`conf.lua` are the preset's boot files. The originals are copied as `game-main.lua` and `game-conf.lua`; a game that
already uses either name or the `ogm-boot` directory is rejected. The source directory is left untouched. The preset
overrides `t.version` to `11.5` and `t.identity` to the configured identity, mapping saves to
`/home/web_user/love/<identity>`. Later calls to `love.filesystem.setIdentity` keep that configured identity so saves
remain in the host-backed directory. Only `saveFiles` are included in host-backed saves. An empty `saveFiles` array
disables the save bridge.

In the game entry, load the staged config and boot it with the same manifest and optional text-input settings:

```ts
import { bootLoveGame } from '@gm/sdk/shim-emscripten/love/runtime';

const runtime = await bootLoveGame({ config: stagedConfig, manifest, build: 'draft', textInput: loveConfig.textInput });
```

The game's manifest supplies key defaults and controls. For host-mediated game-area touch, declare a named pointer
control set with `touchEvents: true`, the five distinct pointer action IDs and their matching action kinds.
The host must advertise both `host.pointerControls.v1` and `host.pointerTouch.v1`; older hosts fail before gameplay
instead of silently reducing a multi-touch gesture to one cursor. The pointer overlay batches ordered contact samples
to leave room under the bridge's rate limit, then carries each contact's ID and position to the game canvas, so SDL
can observe two-finger pinch and twist as well as drag.
Mouse and gamepad pointer controls still use the shared DOM pointer sink.

## Runtime patches and guards

Patches use unique exact anchors and staging fails if an anchor is absent or repeated:

- Expose `FS` for the existing prebuilt payload and save bridge. Remove the upstream IDBFS mount, startup sync and
  `beforeunload` sync: the host owns persistence and restores the declared files before main.
- Replace `_emscripten_run_script`'s `eval` with a no-op and remove the version-mismatch alert, keeping dynamic script
  execution and modal alerts out of the frame.
- Set `SDL_EMSCRIPTEN_KEYBOARD_ELEMENT` to the private prebuilt keyboard target. The prebuilt profile masks physical
  gamepads and their connection events while the game runs. Host action edges are sent to the private target.
- Return false from the SDL fullscreen capability check. The app host owns fullscreen and denies it inside the game
  frame to keep its controls accessible. WebKit emits a permission-policy error even when SDL only reads the denied
  fullscreen capability properties.
- Resolve upstream's hard-coded `#canvas` event target to the configured canvas. When a pointer set is active, ignore
  trusted native mouse and touch events there and deliver the host's synthetic pointer and touch events instead.
- Expose lifecycle hooks that run the Lua boot layer's control step. Pause calls `love.focus(false)` before stopping the
  loop; resume resets `love.timer` and calls `love.focus(true)` before restarting it; disposal calls `love.quit` and
  removes the runtime's event listeners.
- Replace the upstream `window.open` call with an in-frame request event. The preset forwards HTTP(S) URLs and text-input
  activation and rectangle requests over the validated host bridge. `GameFrameOptions.onExternalRequest` lets the
  embedding host decide how to present them; without a handler no navigation is opened. In coarse-pointer game
  frames, `love.keyboard.setTextInput(true, x, y, width, height)` also focuses a visually hidden native input low in
  the frame to summon the device keyboard. The game draws its own prompt and typed text. Committed text, Return and
  Backspace flow to SDL through the private synthetic keyboard target. Disabling text input, pausing or disposing
  removes the input. While the touch input is active, pointer control layouts temporarily yield the game area so a
  trusted tap can focus the input on mobile browsers. The latest requested control layout is restored afterwards.
  Desktop frames retain their existing keyboard isolation. Owned-data frames do not forward the host requests.
- Web Audio constructors are captured by the existing prebuilt audio controller, which applies host volume, mute and
  pause policies. No additional audio implementation is installed by this preset.

The Lua boot layer makes missing `love.filesystem.read` and `load` calls return `nil` and an error message, uses a
pure-Lua polygon triangulator that returns an empty list for degenerate or untriangulable input, and substitutes a
single-thread `love.thread` stub. Stub threads never run; channels are local queues, and `demand` and `supply` do not
block. This prevents crashes but does not emulate threaded work. Games depending on background workers need an
adapter or a threaded runtime.

The sandboxed Chromium test builds its own small game and checks the guards, real frame startup, host key delivery,
native input isolation, two touch contacts, host requests and pause/resume/disposal. It uses no upstream game assets.
