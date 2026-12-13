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
  An optional declared button `input.pauseAction` opens the OGM pause menu on a host that supports it. Physical Start
  maps to that action. Closing the host menu sends a bounded Start press to the game. If the host does not provide
  pause, the action is sent directly to its required binding. Escape opens the host pause menu.
  Optional `input.gamepad` declares the physical binding for each action and control layout. A host must advertise
  `host.externalGamepadMappings` to use these mappings; the adapter reports an error instead of guessing on older hosts.
  A top-level standalone preview can use its keyboard; test physical gamepads inside an OGM host.
- Optional `settings` and `viewport` hooks receive the latest host updates once startup has completed. The initial
  scaffold does not implement saves or snapshots: set `manifest.saves` to false. Imported save integration is separate
  work (#1386); a game requiring persistence needs that integration before use. Do not declare `deterministic` until
  replay restoration exists. Multiplayer and named scenarios also require game-specific integrations. In test builds, optional `state()` returns
  JSON-safe external simulation state with a finite numeric `tick` that advances during play. The SDK pause conformance check fails closed
  without this probe and checks that it freezes on pause and advances after resume. An idle probe fails the check as
  inconclusive; arrange an active simulation for the test build when verifying a turn-based game. Do not expose private game data.

The SDK sends the regular manifest-ready handshake as soon as it mounts; `load.frame` and `load.done` wait for the
adapter's first-frame callback. The scaffold declares `external-game` and an empty editor surface. The editor retains
the preview and conversation rather than suggesting unsupported object controls. Later integrations can expose real
editing capabilities through their own game module.

A shim must be verified with its actual game: check that one controller press causes one action, Escape and Start open
only the host pause, simulation and audio stay frozen while paused, resuming releases stale input, the first visible
frame appears, and closing/reopening the game leaves no live workers or listeners. These are game-specific obligations;
the scaffold cannot prove an arbitrary engine's hooks are correct. Pointer-driven strategy controls, native storage
redirection, threaded runtimes and asynchronous world saves require their respective family/host integrations.
