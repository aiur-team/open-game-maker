# External games: integration families compared (#1377)

Research, 2026-12-10. OGM core main at `6d160066963f23cf050670769b1fd0f7db6c77e8`. Docs only: no code, fork, install,
adapter, catalog entry or ticket comes from this page.

**Status.** External-game work is still research-only (Kevin, 2026-11-26: "save the rest in tickets though, just park
them"). Kevin asked for this comparison on 2026-12-10. It does not unpark #1378–#1391, pick a pilot or rank the liked
games. A like is not approval to import.

**What this page answers.** Section 7.2 of the 11-26 context dump
(`docs/research/2026-11-26-armor-voice-external-games/context-dump.md`, `research` branch): for each integration family,
compare the real upstream interfaces for lifecycle, pause, input, audio, saves, hosting and extensibility, and sort the
work into shared OGM host contracts, engine-family helpers and game-specific shims.

**What it does not cover.** How to play each game unchanged, what the player does, reviews and data/account gates are
#1376 (`docs/research/2026-12-10-external-games-play-originals.md`, PR #2413). Licence verdicts stay with the 11-26
appendix and #1376; this page only notes a licence where it changes the integration shape.

**Method.** Each upstream repo was shallow-cloned at the commit in [Sources](#sources), and its loop, pause, input,
audio, storage, worker and network code was read. OGM was read at the pinned main commit. Nothing was built or run. An
interface seen in source is a fact about that commit. Whether it works inside OGM is **pending evidence** until a build
runs in the real frame. Oil Paint and Painted Valley (patch.gg) could not be reached from this session; their rows use the
11-26 appendix. Labels: **fact** (read in code at a pinned commit), **proposed** (a recommendation, not decided),
**open** (Kevin or a build test decides).

## 1. Answer in one screen

1. **The host contract is already the right shared layer and needs no new protocol.** Every family can be expressed as
   `GameModule.mount` → `GameInstance.pause/resume/dispose/serialize/restore`, plus `input.frame`, `settings` and
   `viewport` (`packages/contracts/src/game.ts`, `packages/contracts/src/bridge.ts`). The mGBA shim
   (`@gm/sdk/shim-mgba`, #1855, PR #2227) already wraps a whole foreign runtime with only this surface. **Fact.**
2. **The work splits into three layers, and most of it sits in the middle one.** Proposed:
   - **L0, host (exists):** bridge, pause menu, away-pause, touch pad, gamepad polling, settings, saves API, lease,
     viewport, CSP.
   - **L1, engine-family helpers (new, reusable, packaged like `shim-mgba`):** one each for "a JS game with its own RAF
     loop", "React/R3F", "Emscripten/SDL", "TeaVM/libGDX" and "a sim in a Web Worker". Each owns the clock gate,
     storage redirect, audio routing and input injection for that runtime.
   - **L2, per-game shim (small config + patches):** action map, which native menus to suppress, save keys or file
     paths, safe-save points, removed network calls.
3. **Pause is the most uneven seam.** Some games have a callable pause (Baron `setPaused`, Server Survival
   `timeScale = 0`, OpenFront `toggle_pause` intent, R3F `frameloop` + use-cannon `isPaused`, Emscripten main-loop
   pause, libGDX `pause()`), but the game-level ones are private or tied to the game's own UI. Others have none (SYNTHBLAST, pmndrs Racing, Cuberun). Every
   native pause shows the game's own pause screen, which Kevin's single-OGM-pause rule (#1700) forbids, so each shim
   must call the pause without the screen. **Fact** for each named game.
4. **Four cross-cutting gaps block whole families, not single games.** These are the real shared-contract work:
   - **Storage in draft frames.** `/d/`, `/p/` and `/l/` frames are sandboxed without `allow-same-origin`
     (`packages/host/src/frame.ts:121`, `services/games-host/src/server.ts:162`), so `localStorage` and IndexedDB
     throw there. Almost every family stores saves in one of the two, and so do Emscripten IDBFS and TeaVM. Published
     `/g/` frames share one origin across all games, so keys can collide.
   - **Threads.** The games host sends COOP but no COEP (`packages/contracts/src/game-headers.ts`), and the frame has
     no `cross-origin-isolated` permission. Warzone 2100's web build, OpenRCT2's upstream web build and the Luanti WASM
     port are compiled with `-pthread`, and Luanti also needs JSPI, so none of them can start today.
   - **Audio on iPhone.** The host audio mirror rebuilds Web Audio nodes but not script processors, worklets or media
     elements (`services/games-host/src/audio-output.ts`). SDL2 and SDL3 on Emscripten play through
     `createScriptProcessor`; Howler `html5: true` (shapez), `new Audio()` (Server Survival) and `<audio>` (Cuberun)
     use media elements.
   - **Save size and shape.** `serialize()` is synchronous, the bridge caps a message at 262,144 bytes
     (`BRIDGE_MAX_BYTES`) and the save API at 512 KiB (`services/api/src/saves/routes.ts:28`). Filesystem games save
     multi-file, asynchronously (`FS.syncfs`) and sometimes bigger.
5. **Input differs most between action games and dense strategy UIs.** Action games map cleanly onto named actions.
   Strategy games (shapez, OpenTTD, Unciv, Freeciv, Wesnoth, BrowserCol, OpenRCT2, 3d.city) are driven by pointer and
   menus. A host d-pad does not make them playable on a controller; they need a virtual cursor or menu navigation,
   which is a new host capability, not a per-game shim. **Proposed.**
6. **Hosting splits cleanly.** Every liked game has a solo path that needs no game server. Exceptions: OpenFront
   multiplayer, a shared Luanti world, Cayley's live map, weather and airport data, Warzone's streamed videos and
   pmndrs Racing's Supabase leaderboard. These are optional features to strip or keep as explicit exceptions (#1391).
   **Fact** from source.

## 2. What OGM gives an external game today

| Concern       | OGM contract (file)                                                                                                                                                                                         | Notes for external games                                                                                                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mount, ready  | `hello` → MessagePort → `ready` with manifest within 30 s; `load.progress`, `load.done`; first frame (`packages/sdk/src/core/boot.ts`, `apps/web/src/features/editor/frame.ts` `readyTimeoutMs`)                | Headless boot with a stub `GameModule` is the external-game pattern (RestoreBound; `bootMgba` passes `headless: true`). `shim-mgba/first-frame.ts` detects a real first WebGL frame for engines the SDK does not draw. |
| Lifecycle     | `lifecycle.pause`, `lifecycle.resume`, `lifecycle.dispose`; `navigation.menuResume`; `host.pause` (game asks host to open its menu); `host.pause.visible`                                                     | SDK pause clears input, pauses its fixed clock and calls `instance.pause()`. It cannot stop a foreign RAF, timers, workers or audio graph; the shim must.                                                       |
| Input         | `input.frame` named actions; manifest `inputs.actions`, `controls` sets, `touchGroups`, `controlBindings`; `HostApi.controls.set/glyph`; `input.rawKey`; Escape reserved for the host (`packages/sdk/src/input/keyboard.ts`) | `inputs.touch: 'self'` is rejected for new manifests. The host owns touch and gamepad; the frame allows `gamepad *` (`packages/host/src/frame.ts:127`), so an engine that also polls `getGamepads()` reads the pad twice. |
| Audio         | `settings` → `mute`, `volume`, `musicVolume`; entry-audio gate; `?audioOutput=host` mirror on iPhone                                                                                                          | Mirror covers `create*()` Web Audio nodes only; script processors, worklets and media elements pass through or stay silent (`audio-output.ts` header comment).                                                  |
| Saves         | `GameInstance.serialize/restore/canSaveNow/migrate`; `save.write`, `save.restore`; `save_slots` + `save_revisions`; 30 s play lease; startup restore (`docs/research/saves-and-snapshots-1454.md`)                | Synchronous `serialize()`; 262,144-byte bridge message; 512 KiB API body. Opaque storage stays opaque to OGM (`SaveData<S>`).                                                                                    |
| Viewport      | `viewport` (w, h, dpr, orientation, safe insets); manifest `presentation`                                                                                                                                    | `shim-mgba/viewport.ts` integer-scales into the safe area and keeps a row free for touch controls.                                                                                                             |
| Editor        | `manifest.controls` + `editorPanels`; `design.apply` → `live` or `restart-scene`; `editor.action`                                                                                                            | Optional. An empty editor (preview + chat only) is the honest default (#1380).                                                                                                                                 |
| Hosting       | CSP `script-src 'self' 'wasm-unsafe-eval'`, `connect-src 'self' blob: data:`, `worker-src 'self' blob:`; COOP `same-origin`, no COEP (`packages/contracts/src/game-headers.ts`)                                | No CDN scripts, no inline scripts, no third-party fetches, no `blob:` scripts. WASM and same-origin workers are allowed. Threads are not.                                                                       |
| Source root   | Standalone repository-root games (#1378, PR #1859)                                                                                                                                                           | A fork can be registered without `games/<slug>`.                                                                                                                                                               |
| Packaged shim | `@gm/sdk/shim-mgba` and `@gm/sdk/shim-mgba/stage`; contract `docs/reference/shim-mgba.md`                                                                                                                     | The first L1 helper. It sets the pattern: config in, patched pinned runtime, version refusal on mismatch.                                                                                                      |

## 3. Families compared

Each table reads one family's upstream code against the OGM seams above. "Shim work" is what an adapter would do; it is
**proposed**, never started.

### 3.1 Browser-native JS/Three.js (Little City, Baron, Server Survival, SYNTHBLAST; also Claude of Duty)

| Seam        | Upstream today (fact)                                                                                                                                                                                                                                                                                                                                                                                                          | Shim work (proposed)                                                                                                                                                                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mount       | Each game owns its own RAF. Baron: fixed-step `Loop` class, 120 Hz sim, clamps a frame to 0.1 s (`src/core/loop.ts`). Server Survival: global `animate()` in `game.js`. SYNTHBLAST: RAF inline in `index.html` driving Three and Pixi. Little City: RAF in `src/app/main.ts`.                                                                                                                                                  | Headless SDK boot, then load the game's entry. First frame through `observeFirstFrame` (already generic WebGL in `shim-mgba/first-frame.ts`; promote to L1).                                                                                                         |
| Pause       | Baron: private `setPaused(p)` suspends its AudioContext and shows its own pause screen; it already pauses on `visibilitychange` and `pagehide` (`src/game/game.ts` 776, 276–286). Server Survival: `timeScale = 0` via `window.handleGameState(0)` (`game.js` 256). SYNTHBLAST: no pause found. Little City: Escape changes camera; no pause found.                                                                                | L1 "loop gate": wrap the game's RAF (or its `Loop.start/stop`) and reset its last-time on resume so no catch-up step runs. L2 names the game's own pause call when it has one, and hides its pause screen.                                                             |
| Input       | Baron polls `navigator.getGamepads()` itself, edge-detects buttons, and uses pad button 9 and Escape for its pause (`src/core/input.ts` 108, `game.ts` 1239); it also has touch. Server Survival and Little City are pointer and touch; no gamepad. Claude of Duty and Cayley poll the gamepad too.                                                                                                                                 | L2 action map into the game's input object (Baron's `wasPressed`/`padWasPressed` sets), never synthetic DOM keys. Turn off the game's own pad polling so the host is the only reader. Pointer-driven builders need the cursor capability in §5.4.                     |
| Audio       | Baron: one Web Audio graph with `suspend()`/`resume()` and a first-tap unlock (`src/audio/audio.ts`). Server Survival: Web Audio SFX plus `new Audio()` music elements and its own mute prefs (`src/services/SoundService.js`). Claude of Duty: synthesized Web Audio mixer.                                                                                                                                                        | Pure Web Audio graphs work with the iPhone mirror. Media-element music (Server Survival) needs §5.3. Map OGM `volume`/`musicVolume` onto the game's master gain; drop the game's own mute UI.                                                                        |
| Saves       | `localStorage`: Baron settings and loadout (`src/core/settings.ts`, `src/plane/loadout.ts`); Server Survival `serverSurvivalSave`, `serverSurvivalSoundPrefs`, `game_locale`. SYNTHBLAST: none.                                                                                                                                                                                                                                  | L1 storage redirect (§5.1): the game's keys become one OGM save blob. Small (kilobytes), so the current save API fits.                                                                                                                                                 |
| Hosting     | Server Survival loads Tailwind and Three r128 from CDNs in `index.html`, blocked by OGM CSP. Little City ships PostHog analytics tooling (`tools/posthog.mjs`, `src/app/analytics.ts`). Baron ships its own service worker template (`src/pwa/sw.template.js`).                                                                                                                                                                       | Bundle CDN dependencies locally; remove analytics and service workers (the host owns caching). No server needed.                                                                                                                                                      |
| Extensibility | Small TypeScript or ES-module sources with Vite (Baron, Little City, SYNTHBLAST) or none (Server Survival). Easy agent edit targets.                                                                                                                                                                                                                                                                                              | Highest-confidence family for the agent edit loop.                                                                                                                                                                                                                    |

**Verdict (proposed):** one L1 helper ("own-RAF JS game": loop gate, storage redirect, first frame, Web Audio volume
hook) plus a 30–80 line L2 config per game. Baron is the cleanest seam set; SYNTHBLAST needs a pause added in the fork.

### 3.2 React/R3F and alternative web runtimes (pmndrs Racing, Cuberun, Pillar Valley)

| Seam        | Upstream today (fact)                                                                                                                                                                                                                                                                                                                                               | Shim work (proposed)                                                                                                                                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mount       | React tree mounts `<Canvas>`. Racing: R3F 8, Three r139, Vite 2 (`src/App.tsx`). Cuberun: R3F 6, React 18 alpha, CRA 4, `mode="concurrent"` (`src/components/CubeWorld.js`). Pillar Valley: Expo 55, React 19, React Native Web, Three r172 WebGPU (`package.json`).                                                                                                    | L1 "React host": render the app root into the OGM page and unmount it on `dispose` (R3F disposes its renderer on unmount). Old toolchains (Vite 2, CRA 4) need a pinned reproducible build first.                          |
| Pause       | R3F `<Canvas frameloop>` accepts `'always' \| 'demand' \| 'never'` (`packages/fiber/src/core/configuration.ts`), which stops every `useFrame`. use-cannon `<Physics isPaused>` stops the physics worker step (`physics-provider.tsx` 21, 102). Racing uses neither. Cuberun has only `gameStarted`/`gameOver` flags (`src/state/useStore.js`). Pillar Valley has `isPaused` and pauses on window blur (`GraphicsView.tsx`, `useAppState.web.ts`). | L1 sets `frameloop="never"` and `isPaused` from one pause store. Game timers held in state (race clock, music sync) still need L2 handling.                                                                                 |
| Input       | Keyboard only in Racing and Cuberun (no gamepad found); Cuberun has two on-screen buttons.                                                                                                                                                                                                                                                                         | L2 maps actions into the game's store (Zustand `set`) directly.                                                                                                                                                             |
| Audio       | Racing: drei `PositionalAudio` (Three audio on Web Audio). Cuberun: Three `AudioListener` + `<audio>` elements synced to the beat (`src/components/Music.js`). Pillar Valley: web audio path returns early (11-26 appendix).                                                                                                                                         | Three's Web Audio works with the mirror; Cuberun's `<audio>` needs §5.3.                                                                                                                                                   |
| Saves       | Cuberun: `localStorage` `musicEnabled` and high score. Pillar Valley: local storage wrapper (`src/runtime/local-storage.ts`) for score, currency, progress.                                                                                                                                                                                                          | Same L1 storage redirect as §3.1.                                                                                                                                                                                          |
| Hosting     | Racing creates a Supabase client against a hard-coded project URL for auth and leaderboard (`src/data.ts` 1–24).                                                                                                                                                                                                                                                   | Remove the Supabase modules; keep a local best time. Never reuse the upstream service.                                                                                                                                     |
| Extensibility | Component trees are easy to edit; old React/R3F versions make agent edits riskier until the build is modernized.                                                                                                                                                                                                                                                  | Modernizing the toolchain is a separate, explicit step.                                                                                                                                                                    |

**Verdict (proposed):** R3F has the best pause primitive of any family (`frameloop` + `isPaused`), so its L1 helper is
small. The cost is the old toolchains, not the integration.

### 3.3 Browser-native strategy (shapez, OpenFront, 3d.city)

| Seam        | Upstream today (fact)                                                                                                                                                                                                                                                                                                                                                         | Shim work (proposed)                                                                                                                                                                                                                                                |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mount       | shapez: its own `Application` and state machine (`src/js/application.js`). OpenFront: a sim in a Web Worker (`src/client/WorkerClient.ts`) fed by `LocalServer` for solo (`src/client/LocalServer.ts`). 3d.city: Micropolis sim in a worker behind `WorkerBridge` (`src/WorkerBridge.js`).                                                                                       | L1 "worker sim" helper: the render side pauses like §3.1; the worker gets a pause message so it stops ticking.                                                                                                                                                       |
| Pause       | shapez: `PausedGameSpeed` (time multiplier 0) and `GameTime.setSpeed()` exist (`src/js/game/time/`), but nothing outside `time/` sets it at this commit. OpenFront: solo pause is a `toggle_pause` intent through `LocalServer` (161–204); multiplayer turns come from the server and cannot be paused locally. 3d.city: speed 0 = paused in `WorkerBridge` (`_gamePaused`). | shapez: call `setSpeed(PausedGameSpeed)` and restore the previous speed. OpenFront: send the intent in solo; in multiplayer the OGM pause must be a menu over a live match, labelled so. 3d.city: set speed 0.                                                       |
| Input       | Pointer- and hotkey-driven building: shapez `InputDistributor` (`src/js/core/input_distributor.js`); no gamepad support found in shapez.                                                                                                                                                                                                                                       | Needs the virtual cursor and radial/menu capability (§5.4). The current d-pad + buttons alone does not make these playable on a controller or a phone.                                                                                                              |
| Audio       | shapez: Howler, music with `html5: true` (media element), `autoSuspend = false` (`src/js/platform/browser/sound.js` 25–171).                                                                                                                                                                                                                                                  | Media-element music needs §5.3; SFX through Howler Web Audio is mirrorable.                                                                                                                                                                                         |
| Saves       | shapez: serialized game dump, compressed, in IndexedDB (`src/js/savegame/savegame.js`, `platform/browser/storage_indexed_db.js`). OpenFront: binary snapshot hooks (11-26 appendix). 3d.city: `SAVEGAME`/`LOADGAME` messages from the worker, `localStorage` (`WorkerBridge.js` 201).                                                                                       | Use the game's own serializer and treat its output as an opaque blob. Big factories and long OpenFront games can exceed 512 KiB, so they need §5.5.                                                                                                                  |
| Hosting     | shapez browser build includes Google and Game Analytics providers (`platform/browser/`). OpenFront solo still calls upstream auth, store, heartbeat and archive services (11-26 appendix).                                                                                                                                                                                    | Strip analytics and upstream service calls; solo needs no server. OpenFront multiplayer is a #1391 server exception.                                                                                                                                               |
| Extensibility | Large but well-structured JS/TS. shapez's Node 16/Yarn build must be pinned before any change.                                                                                                                                                                                                                                                                         |                                                                                                                                                                                                                                                                     |

**Verdict (proposed):** pause and saves are easy here because the games already have a speed control and a serializer.
The cost is controls: this family is why OGM needs a cursor/menu input capability.

### 3.4 Existing Emscripten/WASM (OpenTTD, SuperTux, Warzone 2100)

| Seam        | Upstream today (fact)                                                                                                                                                                                                                                                                                                                                                                                     | Shim work (proposed)                                                                                                                                                                                                                                  |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mount       | Upstream shell pages plus `--pre-js`. OpenTTD: SDL3 video driver, `emscripten_set_main_loop_arg` (`src/video/sdl3_v.cpp` 773), custom `os/emscripten/shell.html` and `pre.js`. SuperTux: SDL3 ports, `emscripten_set_main_loop` (`src/supertux/screen_manager.cpp` 724), 128 MiB initial memory, growth to 512 MiB (`mk/cmake/SuperTux/Emscripten.cmake`). Warzone: own shell with WASM feature detection, a service worker and a 4–8 GiB RAM recommendation (`platforms/emscripten/`). | L1 "Emscripten runtime" helper: replace the upstream shell with the OGM page, build the `Module` object (canvas, `locateFile`, preRun hooks), report load progress from `monitorRunDependencies`, and reuse `observeFirstFrame`.                         |
| Pause       | Emscripten provides `emscripten_pause_main_loop()` / `emscripten_resume_main_loop()` (`emscripten.h` docs). None of the three exposes a pause to JS. The engines' own pause menus are in-engine screens.                                                                                                                                                                                                    | Export one C entry per game (`ogm_pause(bool)`) in the fork that pauses the main loop and the audio device, or call `Module.pauseMainLoop()` and suspend the SDL audio context from JS. Either way the engine's wall clock must not jump on resume.  |
| Input       | SDL3 reads the keyboard and mouse from the canvas and polls `navigator.getGamepads()` itself (`src/joystick/emscripten/SDL_sysjoystick.c`).                                                                                                                                                                                                                                                                | Inject host actions as SDL events through an exported function, or as DOM keyboard events on the canvas if SDL listens there. Turn off SDL's joystick subsystem so the host is the only pad reader. OpenTTD's menus need §5.4.                          |
| Audio       | SDL2 and SDL3 playback on Emscripten use `createScriptProcessor` (`src/audio/emscripten/SDL_emscriptenaudio.c` 342 in SDL2, 259 in SDL3). Emscripten's OpenAL plays through buffer sources (`libopenal.js`), and SuperTux uses OpenAL (`mk/emscripten/AL`).                                                                                                                                                    | SDL audio is silent through the iPhone mirror today; §5.3. OpenAL (SuperTux) is mirrorable.                                                                                                                                                         |
| Saves       | All three mount IDBFS and call `FS.syncfs`: OpenTTD on `/home/web_user/.openttd` (`pre.js` 23–56); SuperTux via `supertux2_syncfs()` after saves (`screen_manager.cpp` 704, `template.html.in` 528); Warzone savegames and config in IndexedDB, asking for persistent storage on save (`platforms/emscripten/README.md`).                                                                                         | L1 "VFS save": mount MEMFS instead of IDBFS (IDBFS throws in an opaque-origin draft frame), restore declared save paths before `main()`, and snapshot them after the engine's own save completes. Multi-file, binary, async: needs §5.5.               |
| Hosting     | OpenTTD's `pre.js` points content downloads at a WebSocket proxy on openttd.org (2–20). Warzone streams campaign videos on demand (README). Threads: Warzone compiles with `-pthread` (`CMakeLists.txt` 201). SuperTux's Emscripten flags have none. OpenTTD's CMake calls `find_package(Threads REQUIRED)`, but no `-pthread` flag was found in its Emscripten files (pending a build).                                                                                                                                                                         | Disable online content and multiplayer for the solo build. Warzone needs §5.2 or a single-thread build; package or drop the videos.                                                                                                                   |
| Extensibility | Large C++ sources. Agent edits are possible but each one needs a full WASM rebuild (minutes) in a pinned toolchain image.                                                                                                                                                                                                                                                                               | The build recipe (#1379) and isolated build worker matter more here than in any JS family.                                                                                                                                                          |

**Verdict (proposed):** this is the family where one L1 helper pays off most: OpenTTD, SuperTux, Warzone, DevilutionX,
OpenRCT2 and the Luanti port all share the same Emscripten `Module` and virtual-filesystem seams, and most of them
also go through SDL for audio and the gamepad. SuperTux
is the closest to working now: no threads, OpenAL audio, a plain main loop.

### 3.5 New or community browser ports (Unciv, Freeciv, BrowserCol, Wesnoth, Endless Sky)

| Seam        | Upstream today (fact)                                                                                                                                                                                                                                                                                                                                                                                                                                     | Shim work (proposed)                                                                                                                                                                         |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mount       | Two runtimes. TeaVM: Unciv compiles Kotlin/libGDX to JS with gdx-teavm (`web/`, pinned TeaVM and gdx-teavm commits in `web/COMPATIBILITY.md`); BrowserCol compiles FreeCol to two WASM-GC modules, client on the page and server/AI in a Web Worker (`README.md`). Emscripten: Freeciv (local-worker WASM fork), Wesnoth and Endless Sky ports (11-26 appendix; not re-read here). | TeaVM games get an L1 "libGDX/TeaVM" helper; Emscripten ports reuse §3.4.                                                                                                                    |
| Pause       | libGDX has `ApplicationListener.pause/resume/dispose`. Unciv's port fixed these to run on the render thread from `visibilitychange`/`pagehide` (`web/BUGS.md` WEB-002). Turn-based games have nothing to stop between turns except AI turns and animations.                                                                                                                                                                                                 | Call the libGDX `pause()`/`resume()` the port already wires to visibility. For turn-based games a true pause is cheap; the AI worker (BrowserCol, Freeciv) must also stop.                  |
| Input       | Pointer- and menu-driven desktop UIs (Scene2D in Unciv). No gamepad.                                                                                                                                                                                                                                                                                                                                                                                       | §5.4 cursor/menu capability. Touch works natively in libGDX; keep it only if OGM does not draw its own pad.                                                                                |
| Audio       | Unciv: Howler through gdx-teavm, music downloaded from Dropbox at runtime (`web/BUGS.md` WEB-020).                                                                                                                                                                                                                                                                                                                                                         | Bundle the music or drop it (CSP blocks the download). Howler Web Audio is mirrorable; `html5` music is not (§5.3).                                                                      |
| Saves       | Unciv: gzip JSON in IndexedDB, about 44 KB for an early game (`web/COMPATIBILITY.md`). BrowserCol: IndexedDB saves with export and import (`README.md`, `just browser saves`).                                                                                                                                                                                                                                                                                 | Small enough for today's save API. Redirect storage (§5.1); late-game Civ saves need measuring.                                                                                             |
| Hosting     | Unciv web multiplayer is disabled (WEB-003). BrowserCol: optional feedback relay (`docs/adr/0009`). No game server for solo.                                                                                                                                                                                                                                                                                                                                 | Static solo.                                                                                                                                                                                 |
| Extensibility | Upstream source is Kotlin or Java; the port layer is a separate fork with its own pinned compiler (Unciv needs an 8 GB TeaVM compile heap). BrowserCol vendors FreeCol without its history.                                                                                                                                                                                                                                                                   | Source-provenance and update strategy per port is a #1379 decision.                                                                                                                         |

**Verdict (proposed):** easy lifecycle (turn-based), small saves, hard controls. The risk is port maturity, which only a
build-and-play test settles (#1387 for Unciv/Freeciv).

### 3.6 Shared engine with several game packs (Mineclonia and VoxeLibre on Luanti)

| Seam     | Upstream today (fact)                                                                                                                                                                                                                                                                                                  | Shim work (proposed)                                                                                                                                                       |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mount    | Upstream Luanti has no web target (no Emscripten files at the pinned commit). The port `paradust7/minetest-wasm` builds with `-pthread`, `-sJSPI`, `-sPROXY_TO_PTHREAD`, `-sOFFSCREENCANVAS_SUPPORT`, `-sWASMFS`, `INITIAL_MEMORY=2013265920` (about 1.875 GiB) and a 22-thread pool (`build_luanti.sh` 15–20, `common.sh` 48–50). Its launcher warns when COEP is missing (`static/launcher.js` 1190). | Cannot start in OGM today: needs §5.2 and JSPI. One L1 engine helper serves both games; each game pack is L2 (pack version, mods, world format).                             |
| Pause    | Single-player Luanti runs a local server thread; the main loop runs on a pthread (`PROXY_TO_PTHREAD`).                                                                                                                                                                                                              | Pausing needs the engine's own singleplayer pause, reached through an exported call; pausing the browser main thread alone does nothing.                                     |
| Input    | Keyboard + mouse look; touch controls exist in Luanti for Android.                                                                                                                                                                                                                                                    | First-person look on a controller maps to a right stick; menus and inventory need §5.4.                                                                                     |
| Audio    | Luanti uses OpenAL (desktop); the port's audio path was not inspected.                                                                                                                                                                                                                                                | Pending evidence.                                                                                                                                                          |
| Saves    | A world is a directory with its own database files. The port uses WASMFS (with an OPFS patch, `emsdk_wasmfs_opfs_subdir.patch`).                                                                                                                                                                                        | Keep the world as an opaque multi-file save (context dump §5.4). Worlds grow to megabytes, so §5.5 is mandatory.                                                           |
| Hosting  | The launcher can ask a proxy to open the game to the internet (`static/launcher.js` 2808–2986).                                                                                                                                                                                                                       | Solo is static. A shared world is a server exception (#1391).                                                                                                              |

**Verdict (proposed):** the heaviest runtime gate of all families, and it is a host gate (isolation, JSPI, memory), not
a shim gate. #1388's 1–2 day viability spike is the right first step if Kevin unparks it.

### 3.7 Engine reimplementations needing original data (OpenRCT2, DevilutionX)

| Seam     | Upstream today (fact)                                                                                                                                                                                                                                                                                                                                                                       | Shim work (proposed)                                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mount    | **Correction to the 11-26 appendix:** OpenRCT2 now has an upstream web target (`scripts/build-emscripten`, `emscripten/static/`), not only community builds. It links SDL2 with `-pthread`, `INITIAL_MEMORY=2GB`, `MAXIMUM_MEMORY=4GB`, `PTHREAD_POOL_SIZE=120`, and its loader fetches a zip and runs the JS and WASM from `blob:` URLs (`emscripten/static/index.js` 23–75). DevilutionX has an upstream Emscripten platform with TCP and ZeroTier off (`CMake/platforms/emscripten.cmake`). | Both are §3.4 Emscripten games. OpenRCT2 also needs §5.2 and must load scripts from same-origin files, because CSP refuses `blob:` scripts.                  |
| Pause    | In-engine pause (both games have one); not exported to JS.                                                                                                                                                                                                                                                                                                                                 | Same exported-pause pattern as §3.4.                                                                                                                       |
| Input    | OpenRCT2: mouse-heavy management UI. DevilutionX: has native controller support upstream.                                                                                                                                                                                                                                                                                                   | DevilutionX maps cleanly onto actions; OpenRCT2 needs §5.4.                                                                                                |
| Audio    | SDL audio on Emscripten → script processor (§3.4).                                                                                                                                                                                                                                                                                                                                         | §5.3.                                                                                                                                                      |
| Saves    | OpenRCT2 mounts IDBFS with `autoPersist` at `/persistent` and at `/RCT` for the player's game data (`index.js` 83–86). DevilutionX mounts IDBFS at `/libsdl/diasurgical` for saves and settings, and preloads MPQs from the server directory (`Packaging/emscripten/emscripten_pre.js`).                                                                                                      | Saves go through §5.5. The player's original data must live in a private per-user store and never in a save, artifact, shim or catalog bundle (#1389).     |
| Hosting  | Static, but useless without lawful original data. DevilutionX is under the Sustainable Use License (`LICENSE.md`), which limits commercial use.                                                                                                                                                                                                                                              | A private data loader is a new host capability (#1389), not a shim.                                                                                        |

**Verdict (proposed):** technically ordinary Emscripten games. What sets them apart is a host feature (private data
import) and rights, not integration.

### 3.8 Scene foundations and external-data experiments (Oil Paint, Painted Valley, Cayley)

| Seam     | Upstream today                                                                                                                                                                                                                                       | Shim work (proposed)                                                                                                                         |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Mount    | Three.js + Rapier + Vite (Oil Paint, Painted Valley; 11-26 appendix, not re-read because patch.gg was unreachable). Cayley: plain JS, vendored Three, no build step (fact).                                                                            | §3.1 helper.                                                                                                                                 |
| Pause    | Cayley: `S.paused` toggled by P, which stops flight and scenery updates (`js/main.js` 368, 504, 557) (fact). Painted Valley: P toggles the paint finish, not pause (appendix).                                                                          | Cayley: set `S.paused` and hide its toast. Painted Valley: add a loop gate.                                                                  |
| Input    | Cayley polls the gamepad and joysticks itself (`js/input.js`) (fact). Painted Valley has gamepad; neither scene has touch (appendix).                                                                                                                  | Turn off native pad polling; map flight axes onto host sticks.                                                                              |
| Audio    | Cayley: AudioWorklet engine sound (`js/audio.js` 8–9) (fact).                                                                                                                                                                                    | Worklets stay silent through the iPhone mirror (§5.3).                                                                                      |
| Saves    | Cayley: config in `localStorage` (`js/config.js`). Scenes: none.                                                                                                                                                                                      | §5.1; little to save.                                                                                                                        |
| Hosting  | Cayley fetches tiles, elevation, weather and airport data from EOX, ArcGIS, OpenFreeMap, Open-Meteo, OurAirports and others (`js/terrain.js`, `js/weather.js`, `js/airports.js`) (fact). OGM's `connect-src 'self'` blocks all of it.                     | Either a bounded pre-packaged region, or an approved data path with the providers' terms. A proxy alone does not settle terms (#1391).      |

**Verdict (proposed):** Oil Paint and Painted Valley are cheap §3.1 integrations but are scenes, not games. Cayley is
blocked by data hosting, not by integration.

## 4. Matrix: what is shared and what is per game

One row per seam; one column per family. **H** = host contract already covers it; **F** = an engine-family helper (L1)
covers it for every game in the family; **G** = per-game shim config or patch (L2); **X** = a host gap blocks it today
(section 5).

| Seam                            | JS/Three | R3F | Strategy (JS) | Emscripten | Community ports | Luanti | Original-data | Scenes |
| ------------------------------- | -------- | --- | ------------- | ---------- | --------------- | ------ | ------------- | ------ |
| Bridge handshake, ready, load   | H        | H   | H             | H          | H               | H      | H             | H      |
| First visible frame             | F        | F   | F             | F          | F               | F      | F             | F      |
| Stop the frame loop             | F        | F   | F             | F          | F               | G      | F             | F      |
| Stop sim clocks, workers, timers | G        | G   | G (worker)    | G          | G (AI worker)   | G      | G             | G      |
| Hide the native pause screen    | G        | G   | G             | G          | G               | G      | G             | G      |
| Away-pause (app switch)         | H        | H   | H             | H          | H               | H      | H             | H      |
| Action map                      | G        | G   | G             | G          | G               | G      | G             | G      |
| Single gamepad reader           | G        | —   | —             | F (SDL)    | —               | F      | F             | G      |
| Cursor / menu navigation        | —        | —   | X             | X (OpenTTD) | X              | X      | X (OpenRCT2)  | —      |
| Volume and mute                 | F        | F   | F             | F          | F               | F      | F             | F      |
| iPhone audio                    | H        | H/X | X (media)     | X (SDL)    | X (html5)       | ?      | X (SDL)       | X (worklet) |
| Save capture                    | F        | F   | G             | F (VFS)    | F               | F      | F             | F      |
| Storage in draft frames         | X        | X   | X             | X          | X               | X      | X             | X      |
| Save size above 512 KiB         | —        | —   | X             | X          | ?               | X      | X             | —      |
| Threads (COEP)                  | —        | —   | —             | X (Warzone) | ?              | X      | X (OpenRCT2)  | —      |
| Third-party network             | G        | G   | G             | G          | G               | G      | —             | X (Cayley) |

The pattern: everything marked **G** is small and specific (which function, which key, which screen). Everything
marked **F** repeats inside a family and belongs in a packaged helper. Everything marked **X** is the same handful of
host gaps.

## 5. Host gaps the comparison exposes

These are the candidate shared-contract changes. Each is **proposed**; none is filed or started, and each maps to an
existing parked ticket.

### 5.1 Storage redirect for frames without storage (#1380, #1386)

- **Gap:** draft, preview and live frames have an opaque origin, so `localStorage` and IndexedDB throw. Published
  frames share one origin, so two games that both use `localStorage.save` collide.
- **Proposed:** an L1 storage shim installed before the game's scripts. It backs `localStorage` with an in-memory map
  seeded from `save.restore`. Emscripten families mount MEMFS where they mounted IDBFS. TeaVM and IndexedDB families
  get an in-memory IndexedDB (or the game's own export call). The game's keys or paths are captured as one OGM save.
  The mGBA shim already does this for its emulator (`EJS_disableDatabases`, `EJS_disableLocalStorage`, in-memory
  saves), so the pattern is proven.
- **Per game:** the allow-list of keys, paths or stores that make up the save.

### 5.2 Cross-origin isolation for threaded builds (#1385)

- **Gap:** Warzone 2100 (`-pthread`), OpenRCT2 (`-pthread`, pool 120) and the Luanti port (`-pthread`, JSPI) need
  `SharedArrayBuffer`, which needs COOP + COEP on the app and the frame, plus `cross-origin-isolated` in the frame's
  `allow`. Emscripten's pthreads doc says pthreads code "will not work in deployed environment unless these headers are
  correctly set".
- **Proposed:** first prefer single-thread builds per game (the House of Loki spike took the same route for its
  emulator). Isolating the app's play route is a separate core project: the games host already sends COOP and
  CORP, but the app page, the frame's `allow` list and every cross-origin resource the app loads would need to change
  as well.

### 5.3 Audio that the iPhone mirror cannot rebuild (#1385)

- **Gap:** the host's audio mirror (#1636, #1668) handles `create*()` Web Audio nodes only. These stay silent or
  bypass it: SDL2/SDL3 Emscripten output (script processor); Howler `html5` music (shapez, Unciv), `new Audio()`
  (Server Survival) and `<audio>` (Cuberun); AudioWorklet engines (Cayley).
- **Proposed (open, needs an iPhone test):** either
  - an L1 replacement audio backend per runtime (for example, an SDL audio callback that feeds buffer sources the
    mirror can rebuild, and music loaded as Web Audio buffers instead of media elements); or
  - a manifest flag for frame-owned audio that relies on a tap inside the frame.

  The House of Loki spike raised the same risk for EmulatorJS.

### 5.4 Cursor and menu navigation as a host input capability (#1380)

- **Gap:** the host draws a pad and sends named actions. Strategy, sim and builder games are driven by a mouse: click,
  drag, scroll-zoom and hover menus. A controller or a phone cannot drive shapez, OpenTTD, OpenRCT2, Unciv, Freeciv,
  Wesnoth, BrowserCol or 3d.city with buttons alone.
- **Proposed:** a declared `pointer` control set. The host shows a virtual cursor moved by a stick or by touch-drag,
  with primary, secondary, drag and zoom actions. The shim turns them into the engine's own pointer events
  (`pointerdown`/`pointermove` on the canvas, or SDL mouse events). This is one host feature that serves every
  strategy game. Without it, each game would invent its own controls.

### 5.5 Binary, multi-file and asynchronous saves (#1386)

- **Gap:**
  - `serialize()` is synchronous, but `FS.syncfs` and engine save hooks are asynchronous.
  - A save is one value, but Emscripten games save directories.
  - Bridge messages are JSON strings capped at 262,144 bytes, and the API caps a save at 512 KiB.
- **Proposed (as 11-26 §8 already lists):** an optional async `snapshot()` capability, plus a "last safe save" the
  shim refreshes after each native save completes (the mGBA shim checkpoints on SRAM change in the same way). Saves
  move as chunked binary with a digest. A file-bundle format declares paths and never includes game data archives.
  Small saves (Unciv, BrowserCol, all JS families) already fit today.

### 5.6 Native-reader suppression as a conformance check (#1380)

- **Gap:** Baron, Cayley, Claude of Duty and every SDL game poll `navigator.getGamepads()` inside the frame. Because
  the frame allows `gamepad *`, the same press reaches both the game and the host. Several games also bind Escape or
  pad Start to their own pause, but Escape belongs to the host.
- **Proposed:** add a check to the existing pause and input conformance tests: with a pad connected, one host press
  produces exactly one game action, and Escape or Start opens only the OGM pause. The mGBA shim does this already
  (START opens the OGM pause first).

## 6. What a family helper would contain

A **proposed** shape, drawn from the one helper that exists (`shim-mgba`). It is not an API decision.

| Part                   | Generic (L1, packaged)                                                                                       | Game supplies (L2 config)                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| Boot                   | Headless `boot()` with a stub `GameModule`, `load.progress`, first-frame `ready`, `load.done`                | Entry script or `Module` factory, canvas selector, native size                |
| Pause                  | Loop gate (RAF, R3F `frameloop`, Emscripten main loop, libGDX `pause`), audio suspend, input release          | The game's own pause call if it has one; which pause screen to hide          |
| Input                  | Action frames → the runtime's input (game store, SDL events, libretro buttons); native pad reader off          | Action list, `controls` sets, `controlBindings`, pointer set if any          |
| Audio                  | Settings → master gain; mirror-compatible backend where the runtime allows                                   | Music vs effects buses if the game separates them                            |
| Saves                  | Storage redirect (memory `localStorage`, MEMFS, in-memory IDB); checkpoint after a native save               | Keys, paths or stores in the save; safe-save signal; `saveSchemaVersion`     |
| Viewport               | Fit into the safe area; integer scaling for pixel games                                                      | Logical size, orientation, pixel or smooth                                   |
| Build                  | Stage the pinned runtime, refuse an unknown version, check CSP (no CDN, no inline, no `blob:` scripts)        | Pinned upstream commit, build command, lockfile, licences (#1379)            |

Candidate helpers, in the order the comparison suggests they repay the effort (**proposed**, not a plan):

1. **Emscripten/SDL**: six liked games share it (OpenTTD, SuperTux, Warzone, OpenRCT2, DevilutionX, the Luanti port),
   and most of the shared host gaps show up here.
2. **Own-RAF JS game**: the largest number of small games (Little City, Baron, Server Survival, SYNTHBLAST, Claude of
   Duty, Cayley, Oil Paint, Painted Valley).
3. **Worker sim**: shapez-style speed control plus OpenFront and 3d.city workers.
4. **R3F**: small helper, gated on old toolchains.
5. **TeaVM/libGDX**: Unciv and BrowserCol, after their ports pass play tests.

## 7. Corrections to the 11-26 appendix

These change facts the parked tickets rely on. Each one was read at the commit in [Sources](#sources).

- **OpenRCT2** has an upstream Emscripten build (`scripts/build-emscripten`, `emscripten/static/`). The 11-26 appendix
  said there were only community routes. That build uses threads and loads its scripts from `blob:` URLs, so the
  isolation and CSP gates apply (#1389).
- **OpenTTD**'s web build now uses SDL3, not SDL2 (`src/video/sdl3_v.cpp`). SDL3 still plays audio through a script
  processor.
- **shapez** has a paused game speed in code, but no caller sets it at the pinned commit. A shim can still use it.
- **Server Survival** loads Three r128 and Tailwind from CDNs (`index.html` 26–27). Its "no backend" note in the 11-26
  appendix still holds, but its static build fails OGM CSP until those are bundled.
- **The mGBA shim exists** (#1855, PR #2227, merged 2026-12-10). It is the first packaged shim and the model for every
  helper above. #1384 (catalog and packaged shims) should cite it.

## 8. Open questions

| Question                                                                                                                | Recommended default                                                                                     | What changes if answered differently                                                         |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Kevin: are strategy and sim games (shapez, OpenTTD, Unciv, OpenRCT2) meant to be playable on a controller or phone, or desktop-first? | Desktop-first with mouse; plan the host cursor capability (§5.4) before promising controller play       | If controller or phone is required, §5.4 becomes a prerequisite for that whole family        |
| Kevin: for a game with its own pause screen, may the in-game screen stay when it holds real content (inventory, run stats), as decided for House of Loki D2? | Yes when it holds content; never as a second pause menu                                                | If no, more games need source patches to split pause from inventory                          |
| Engineering (record, do not ask): threaded builds                                                                       | Prefer single-thread builds; treat app-wide cross-origin isolation as its own core project               | If isolation lands first, Warzone, OpenRCT2 and Luanti open up without rebuilds             |
| Engineering (record, do not ask): helper packaging                                                                      | Ship each family helper inside `@gm/sdk` like `shim-mgba`, versioned with the core release              | A separate package per helper would need its own release process (#1384)                     |
| Pending evidence: iPhone audio for SDL, media-element and worklet games                                                 | Test SuperTux (OpenAL, should work) and OpenTTD (SDL3, expected silent) on an iPhone before choosing §5.3 | Decides between an audio backend per runtime and a frame-owned-audio flag                    |

## 9. Ticket map

How the findings feed the parked series if Kevin unparks it. No ticket is changed by this page.

| Ticket | Finding that informs it                                                                         |
| ------ | ----------------------------------------------------------------------------------------------- |
| #1379  | Build recipes: Emscripten and TeaVM rebuilds need pinned toolchain images; old JS toolchains     |
| #1380  | §5.1 storage redirect, §5.4 cursor capability, §5.6 single-reader check, empty editor default    |
| #1384  | Section 6 helper shape; `shim-mgba` as the first catalog shim                                   |
| #1385  | §5.2 isolation, §5.3 audio, Emscripten helper first                                             |
| #1386  | §5.5 async, multi-file and binary saves; JS families fit today                                  |
| #1387  | Unciv and BrowserCol lifecycles are easy; port maturity is the risk                             |
| #1388  | Luanti needs isolation, JSPI and about 1.875 GiB initial memory before any shim work            |
| #1389  | OpenRCT2 upstream web build (threads, `blob:` scripts); DevilutionX licence; private data store |
| #1391  | OpenFront multiplayer, shared Luanti worlds, Cayley data, Racing leaderboard                    |

## Sources

OGM (core main `6d160066963f23cf050670769b1fd0f7db6c77e8`):

- `packages/contracts/src/game.ts`: `GameModule`, `GameInstance`, `HostApi`, `PlayerSettings`, `Viewport`
- `packages/contracts/src/bridge.ts`: message envelopes, `BRIDGE_MAX_BYTES`
- `packages/contracts/src/game-headers.ts`: CSP, COOP and the absence of COEP
- `packages/host/src/frame.ts`: frame `sandbox` and `allow`
- `services/games-host/src/server.ts`: sandbox CSP on `/p/`, `/d/` and `/l/`
- `services/games-host/src/audio-output.ts`: iPhone audio mirror and its limits
- `services/api/src/saves/routes.ts`: `MAX_SAVE_BYTES`
- `packages/sdk/src/shim-mgba/` and `docs/reference/shim-mgba.md` (#1855, PR #2227)
- `docs/research/saves-and-snapshots-1454.md`
- `research` branch: `docs/research/2026-11-26-armor-voice-external-games/context-dump.md` (sections 5, 7.2 and the
  appendix) and `docs/research/2026-12-01-first-external-game/README.md`

Upstream (public; shallow clones read on 2026-12-10):

| Project                     | Repository                                                                                       | Commit                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| Baron                       | [dai-studio/ex-baron](https://github.com/dai-studio/ex-baron)                                    | `6446159fea6cce3a685321d9499040d4e6f0e8ff` |
| Server Survival             | [pshenok/server-survival](https://github.com/pshenok/server-survival)                            | `26f4f62a28de49950150696f85f7381c2e3b07e9` |
| SYNTHBLAST                  | [brianrisk/SYNTHBLAST-threejs-game](https://github.com/brianrisk/SYNTHBLAST-threejs-game)        | `69259d57f9bb4f18e8b903cc83a1642cd3e1c69b` |
| Little City                 | [yaoderek/littlecity](https://github.com/yaoderek/littlecity)                                    | `8f376b15d0e38d6b4e91ebae531a599166c9592a` |
| Claude of Duty              | [mshumer/Claude-of-Duty](https://github.com/mshumer/Claude-of-Duty)                              | `d9b237b75c9304ab8d9ef4cfa0c3568c7c11a853` |
| pmndrs Racing               | [pmndrs/racing-game](https://github.com/pmndrs/racing-game)                                      | `7816a5d954b75e6ad853ae4e4f0cbbd628072643` |
| Cuberun                     | [akarlsten/cuberun](https://github.com/akarlsten/cuberun)                                        | `b3581ac0fbaa4293c571d8935c11cb454b29be03` |
| Pillar Valley               | [EvanBacon/pillar-valley](https://github.com/EvanBacon/pillar-valley)                            | `a79316d1614fa95cc51e6aed2264ad8e4b1d9595` |
| react-three-fiber           | [pmndrs/react-three-fiber](https://github.com/pmndrs/react-three-fiber)                          | `d23a8b4b6415ba8df3516a37d379c076c5343e28` |
| use-cannon                  | [pmndrs/use-cannon](https://github.com/pmndrs/use-cannon)                                        | `601a417ad42d939467e1d73e99e73f859d083c65` |
| shapez                      | [tobspr-games/shapez.io](https://github.com/tobspr-games/shapez.io)                              | `8a79de5255fb6756f3a1d26579b1e9bc36e0c811` |
| OpenFront                   | [openfrontio/OpenFrontIO](https://github.com/openfrontio/OpenFrontIO)                            | `db3ad539890262d14743ac88acad2166df25e127` |
| 3d.city                     | [lo-th/3d.city](https://github.com/lo-th/3d.city)                                                | `60fc6de2451ac6cf4df211a7cdae6c55c97e73c7` |
| OpenTTD                     | [OpenTTD/OpenTTD](https://github.com/OpenTTD/OpenTTD) (`os/emscripten`, `src/video`)             | `ed3f22f9dea3ff2676ed5d3507ef1da2f5097a1a` |
| SuperTux                    | [SuperTux/supertux](https://github.com/SuperTux/supertux) (`mk/emscripten`, `mk/cmake`)          | `16039da3a622bf0e58bcce86497816f95e535ee0` |
| Warzone 2100                | [Warzone2100/warzone2100](https://github.com/Warzone2100/warzone2100) (`platforms/emscripten`)   | `7c0e14e408cd943d697c0957dd70dedc22ea09d8` |
| Unciv                       | [yairm210/Unciv](https://github.com/yairm210/Unciv) (`web/`)                                     | `5a2e2548eef1a31c52b76b9c1ebe60889cd8ebd7` |
| BrowserCol                  | [shivan2418/browsercol](https://github.com/shivan2418/browsercol)                                | `19719e747cef04fa8f5002bfb9b4f3e22bd18fec` |
| Luanti                      | [luanti-org/luanti](https://github.com/luanti-org/luanti)                                        | `b9f2853b39cef24b8c10b419a831c2819728486d` |
| Luanti WASM port            | [paradust7/minetest-wasm](https://github.com/paradust7/minetest-wasm)                            | `9d33f63176aa4d46c069274610b148a13b03c00f` |
| OpenRCT2                    | [OpenRCT2/OpenRCT2](https://github.com/OpenRCT2/OpenRCT2) (`emscripten/`, `scripts/`)            | `7b4c5109286229b9b08b2a63f07909e38489d259` |
| DevilutionX                 | [diasurgical/DevilutionX](https://github.com/diasurgical/DevilutionX) (`CMake/platforms`, `Packaging/emscripten`) | `e33eee28d016bb5c6c352a0551f886569c956bbb` |
| Cayley                      | [lauramionel/cayley-flight-simulator](https://github.com/lauramionel/cayley-flight-simulator)    | `2d52a5b76208c19d9dcd18ac1a3f954e859f6948` |
| SDL 2 (Emscripten audio)    | [libsdl-org/SDL](https://github.com/libsdl-org/SDL) branch `SDL2`, `src/audio/emscripten`         | `0000a4b07a9cf42ec8327bc2a5e466253a432b49` |
| SDL 3 (audio, joystick)     | [libsdl-org/SDL](https://github.com/libsdl-org/SDL) `src/audio/emscripten`, `src/joystick/emscripten` | `fdb6e4430eef5e2414de3001148db4700b1c504a` |
| Emscripten                  | [emscripten-core/emscripten](https://github.com/emscripten-core/emscripten): `site/source/docs/api_reference/emscripten.h.rst` (main-loop pause), `Filesystem-API.rst` (MEMFS, IDBFS, `syncfs`, `autoPersist`), `site/source/docs/porting/pthreads.rst` (COOP/COEP), `src/lib/libopenal.js` | `69746142aec226eb99d983c6fd6bf2670a383ca1` |

Not re-read in this pass, from the 11-26 appendix: Oil Paint and Painted Valley (patch.gg, not reachable from this
session), Freeciv WASM, Wesnoth and Endless Sky browser ports.
