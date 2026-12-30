# External game adapter (`@gm/sdk/external`)

The adapter connects an existing browser game to OGM's SDK bridge. The game stays in its own editable repository and
uses its own pinned build and assets. This scaffold does not import a game, change its licence, or provide an engine.

Call `bootExternalGame({ manifest, adapter, build, canvas? })` from the game's entry point. The manifest declares the
OGM action names, touch control sets, keyboard bindings and presentation in the normal SDK format. Put the manifest in
`gm.manifest.json` and include `external-game` in its capabilities so the conformance runner can inspect it without
importing or restructuring upstream source. The runner's builds currently require Vite. `canvas`, when
supplied, lets the SDK read its keyboard mapping.

The Vite configuration must define the build kind at compile time so published bundles omit test hooks. Match the
templates: in `defineConfig(({ mode }) => ...)`, set `define.__GM_BUILD__` to
`JSON.stringify(mode === 'published' ? 'published' : mode === 'test' ? 'test' : 'draft')`. Declare
`__GM_BUILD__` as `'draft' | 'test' | 'published'` in the entry point and pass it as `build` to `bootExternalGame`.
Run `gm-sdk check <gameDir>` on a host allowed to run the game; the conformance runner builds test and published
variants using those Vite modes.

Use `gmBuildArtifacts` from `@gm/sdk/vite` or stage equivalent artifacts for OGM preview and publication. The build
output needs `index.html`, `manifest.json`, `design/design.json`, and `credits.json`. For an empty editor, the design
document can have `schemaVersion: 1` and empty `globals` and `entities` objects. Keep asset paths relative to the build.
The plugin reads the design directory and `assets.lock.json` to generate the design and credits artifacts.

Supply these hooks through `ExternalGameAdapter`.

- `start({ host, firstFrame, renderedFrame, progress, attachCanvas, isPaused, signal })` mounts the game. Call `firstFrame()` only after a visible game frame
  is drawn, and call `renderedFrame()` immediately after each real draw so screenshots sample an actual frame. If the game creates its canvas during startup, call `attachCanvas(canvas)` to install the SDK keyboard
  mapping. Use `signal` to cancel asynchronous startup on disposal and check `isPaused()` after asynchronous work.
  Report real download or initialization work with `progress({ phase, loaded, total, cachedBytes })` during long starts.
  Startup waits until an initial host save restore has finished.
- `pause()` must stop the actual simulation, its timers or workers and audio; `resume()` restarts them without a
  catch-up jump. Both hooks must be safe as soon as `start()` is called, including while its promise is pending;
  latch the desired state if the engine is not ready yet. Suppress the game's duplicate pause menu. `dispose()`
  releases the game's resources.
- `input.bindings` maps every declared action to a function that updates the engine for one player. The scaffold calls
  a binding when the value changes, including the neutral value on release. `input.release()` releases all held engine
  inputs on pause and disposal. `input.disableNativeReaders()` must disable the game's own keyboard and gamepad
  readers and hide the game's own touch-controller overlay before startup, then return a function restoring them on
  disposal. Preserve native canvas pointer and touch gestures; the scaffold does not capture those gestures.
  Use an optional declared button `input.pauseAction` to forward Start to the game. On hosts with pause and menu
  resume, physical Start opens the host menu and closing it sends a bounded Start press to the game. Other hosts
  forward Start directly to the action's binding. Escape opens the menu on hosts with pause support.
  Declare one home layout and at most one for the menus ([choose the layout](choose-layout.md)), however many screens the game has, and switch
  between the two as its screen changes:
  `context.host.controls?.set({ layout: 'menu' })` from the adapter, read from the game's own state. A LÖVE game picks it
  in Lua: `if love.ogm then love.ogm.controls('menu') end`, as often as every update. The `gameplay` set shows until then.
  Say in the same place whether a game is going on: `context.host.setInPlay?.(false)` on the title and the menus before a
  game, `true` in a game. In Lua: `if love.ogm and love.ogm.inPlay then love.ogm.inPlay(false) end`. A player who leaves
  the app then comes back to that title, and to the pause menu only from a game. A game that says nothing comes back to
  its title too.
  Optional `input.gamepad` declares the physical binding for each action and control layout. Give the D-pad its own
  `dpad` binding to read it. The adapter requires the host to advertise `host.externalGamepadMappings` for those layouts.
  A top-level standalone preview can use its keyboard; test physical gamepads inside an OGM host.
- Optional `settings` and `viewport` hooks receive the latest host updates once startup has completed. Use `storage`
  for supported imported saves. Leave `manifest.saves` false for adapters that have no save integration. Named
  snapshots, replay restoration, multiplayer and scenarios require their respective game integrations. In test builds,
  optional `state()` returns JSON-safe simulation state with a finite numeric `tick` that advances during play.
  The SDK pause conformance check fails closed
  without this probe and checks that it freezes on pause and advances after resume. An idle probe fails the check as
  inconclusive; arrange an active simulation for the test build when verifying a turn-based game. Do not expose private game data.

A LÖVE game's editor controls and buttons go to `bootLoveGame` as `design: { schema, controls }`. The game reads them
in a port file with `love.ogm.onDesign`, `love.ogm.onAction` and, for a file's own `local`, `love.ogm.set`; its author's
files stay unchanged. See "LÖVE games" in `packages/sdk/README.md`. An adapter's own `editor` may leave `serialize` and
`restore` out of what it mounts, and saving then works as it does with no editor.

The SDK sends the regular manifest-ready handshake as soon as it mounts; `load.frame` and `load.done` wait for the
adapter's first-frame callback. The scaffold declares `external-game` and an empty editor surface. The editor retains
the preview and conversation rather than suggesting unsupported object controls. Later integrations can expose real
editing capabilities through their own game module.

## Scoped saves

Set `adapter.storage.config` with a `saveSchemaVersion`, exact imported-save compatibility, and the allowlists for the backends
this game uses. At `start()`, `context.storage` holds the selected save that the host restored while startup was held.
Pass its `localStorage` or `indexedDB` and `indexedDBKeyRange` to the upstream module before evaluating it. Stage runtime
imports or storage bindings through that provider. The games host keeps the opaque frame bootstrap and native globals
in place, including for published frames.
For Emscripten, call `context.storage.attachMemfs(FS)` after filesystem initialization and before invoking native main.
Put the game's native flush in `adapter.storage.beforeCapture` and report unsafe checkpoints with `canCapture()`.
The adapter uses one automatic save slot. Reopen the selected build to restore native state before the engine starts.
Scenarios and editor reviews keep their existing host save eligibility.

Declare IndexedDB names, versions, out-of-line string or number keys and object stores before first open. Stage a
runtime export adapter for code that needs native upgrades, writable cursors, or structured-clone values outside the
supported record codec. LocalStorage scratch keys stay in the frame. The default limits are 4 MiB of captured data and
256 allowed entries across backends. In tests, check restored bytes before the first playable tick and preserve the
previous durable revision when a capture or restore is rejected.

A shim must be verified with its actual game: check that one controller press causes one action, Escape and Start open
only the host pause, simulation and audio stay frozen while paused, resuming releases stale input, the first visible
frame appears, and closing/reopening the game leaves no live workers or listeners. These are game-specific obligations;
the scaffold cannot prove an arbitrary engine's hooks are correct. Pointer-driven strategy controls and threaded runtimes require their respective family and host integrations.
