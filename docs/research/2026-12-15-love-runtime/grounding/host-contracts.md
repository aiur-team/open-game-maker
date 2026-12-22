# Spike B — Host-facing contracts for imported games (saves, input, touch, audio, pause, viewport) and how Loki plugs in

Evidence: OGM `origin/main` @ `aeb5922e9` (), Open Games `origin/main` @ `adaedaaf`
(open-games), Loki branch `origin/aiur/1855` @ `334a12e9`, OGM `aiur/shim-proof-prerequisites` @ `3265a4acd`,
the first LÖVE game @ `bb55e1d` (<game fork>). Read-only; nothing was built or run. "Unverified" marks inference.

## 0. Headline findings

1. **Much of the core work already exists on main, more than 2629/2630 suggest.** `@gm/sdk/external` (`packages/sdk/src/external/`)
   has `bootExternalGame` (L1 player: bridge, startup hold, pause, input, first frame), `createExternalStorage` with a
   **MEMFS (Emscripten FS) save backend** (`attachMemfs`), localStorage/IndexedDB backends, the binary imported-save
   bundle (`OGMSAV01`, `packages/contracts/src/imported-saves.ts`), `createImportedAudio` (PCM/media scheduler) and
   `connectExternalPointer`. #2534/#1386 binary save transfer has landed: the API accepts `x-save-format: ogm-imported-v1`
   (`services/api/src/saves/routes.ts:42-43`). The `aiur/shim-proof-prerequisites` branch was the vehicle for this. It is
   now an older ancestor-like snapshot (storage.ts differs by 113+/78- from main). **Do not build on that branch; use main.**
2. **No Emscripten/SDL family shim exists yet.** `@gm/sdk/shim-emscripten` is specified in `docs/research/2631.md`
   (#2703: `ShimAdapterV1<EmscriptenConfigV1>`, OpenAL pause/gain, main-loop pause, MEMFS seed before `callMain`), but
   `packages/sdk/src/` has no `shim-emscripten`. love.js is an Emscripten (SDL2 + OpenAL) build, so the first LÖVE game lands on this gap.
3. **Three different L1 "players" exist today, which is a DRY risk.** (a) `shim-mgba` calls `core/boot` directly
   (`shim-mgba/boot.ts:1`) and does not use `bootExternalGame`. (b) `shim-jsloop` composes `ShimAdapterV1` runtime *inside*
   `bootExternalGame` (`shim-jsloop/boot.ts:14` "Reuse the external-game player's one bridge, initial save hold, async
   checkpoint and pause policy"). (c) The standalone repo template uses `boot` + `createShimHostV1` (`game-repo-template/templates/standalone/src/main.ts`).
   **Recommendation:** the first LÖVE game follows the jsloop pattern (b): a family runtime driven by `bootExternalGame`. Do not add a fourth player.
4. **Loki on Open Games main still carries its own copy of the shim** (`games/house-of-loki/src/{sram,host-input,keypad,start-gate,viewport,…}.ts`,
   1,074 lines, `main.ts` calls `boot` directly). `aiur/1855` replaces it with `bootMgba({...gameConfig, build})` (43 files, +620/−928),
   but its merge-base (`dfa75862`, 2026-12-11) is **21 Loki commits behind main**: initials form, speed gate, music restore,
   landscape initials panel and core bumps. It needs a reconcile before cutover, as 2629 §cutover step 1 says.

## 1. Cloud saves

### 1.1 What a game sees (native OGM game, e.g. `games/blobs`)
- Contract: `GameInstance` in `packages/contracts/src/game-runtime.ts:42-75`: `serialize(): SaveData<S>` (sync), optional
  `serializeAsync()`, `canSaveNow()`, `canRestoreNow()`, `restore(save)`, `restoreAsync(save)`, `migrate`/`migrateAsync`,
  `onSaveWritten`. `SaveData = { saveSchemaVersion, data }`. Blobs: `src/game.ts:627-660` returns `{ saveSchemaVersion: 1, data: { match, profile } }` (JSON).
- Manifest (`packages/contracts/src/game.ts:158-166`): `saves: boolean`, `manualSaveSlots?: boolean`, `saveSchema`, `migratesFrom`,
  and imported fields `asyncSaves`, `importedSave: ImportedSaveCompatibility`, `importedSaveMigratesFrom[]` (`imported-saves.ts:21-28`).
- Triggers: the SDK save machine (`packages/sdk/src/saves/machine*.ts`, wired in `core/boot.ts:389-411`) writes on `pause`,
  `hidden`, `interval` (default `30_000` ms, `machine-controller.ts:26`, only when dirty), `checkpoint` and `manual`. A game requests a
  checkpoint with `host.events.emit('checkpoint', …)` (`core/host-api.ts:191`). Dirty is marked per runtime step.
- Slots: `auto` plus `1|2|3` (`contracts/src/saves.ts` `SaveSlotSchema`). The user-facing flow is **Menu → More → Saves** (`docs/player-access.md`,
  `apps/web/src/routes/game/SaveSlotsSheet.tsx`, `PlatformHud.tsx:359`). Revisions have `status: ok|needs_migration|unsupported_old|incompatible_after_rollback`.
- **Screenshots with saves:** a ≤32 KiB `data:image/webp` thumbnail (`saves.ts` `saveThumbnailSchema`; `sdk/src/saves/thumbnail.ts:355-369`,
  160×90). It is captured **only when `manifest.manualSaveSlots`** (`core/boot.ts:350-353` "Only manual save slots show a thumbnail").
- Size and format limits: the JSON route is ≤512 KiB (`routes.ts:41 MAX_SAVE_BYTES`). The imported binary bundle is ≤8 MiB decoded and ≤256 files
  (`IMPORTED_SAVE_MAX_BYTES`, `IMPORTED_SAVE_MAX_FILES`), gzip-uploaded as `application/octet-stream` (+128 KiB, `routes.ts:42`).
  The external adapter's default captured-data budget is 4 MiB (`EXTERNAL_STORAGE_DEFAULT_BYTES`). Server quotas are game 256 MiB / user 512 MiB / instance 2 GiB
  (`services/api/src/saves/store.ts:35`).
- Persistence: SQLite table `save_revisions` (`store.ts:123-310`), keyed user/game/slot/revision with branchId, buildId, releaseId, saveSchemaVersion,
  sha256, deviceId and reason. A play lease (`PlayLeaseSchema`, 423 on mismatch) prevents two-device clobbering.
- Offline: the frame has no storage. The app (`apps/web/src/routes/game/player-saves.ts:81`) owns `SaveClient` plus `Outbox.open('ogm-saves-v2')`
  (IndexedDB in the app origin, `sdk/src/saves/outbox.ts`). Writes queue and replay with idempotency keys (deviceId and clientSeq). Startup restore comes from
  the local cache when offline (`player-saves.ts:189-200`).
- Namespacing: per user/game/branch (`OutboxScope`). Imported bundles also carry `ImportedSaveCompatibility {upstream, engine, game, mods, shim, format, namespace}`.
  An exact match is required unless the game lists `importedSaveMigratesFrom` (`storage.ts` `restoreBundle`).

### 1.2 How shim-mgba / Loki map SRAM
- `packages/sdk/src/shim-mgba/sram.ts` `createSramStore()`: `attach(SramFile)` writes the restored bytes into the core's FS before ROM boot.
  `flush()` calls `saveSaveFiles()` and reads `.srm`. `data()` returns base64 or null. `replace()` reloads and restarts.
- `shim-mgba/module.ts:57 SRAM_POLL_MS = 1000` polls for SRAM changes and checkpoints. `serialize: () => ({ saveSchemaVersion: MGBA_SAVE_SCHEMA_VERSION, data: engine.sram.data() })`
  (`module.ts:124`). **JSON route, base64 string, not the imported bundle.**
- Start gate: the ROM waits ≤`RESTORE_WAIT_MS = 12_000` for the host restore (`boot.ts:64`; host deadline 10 s). EmulatorJS storage is disabled
  (`EJS_disableDatabases`, `EJS_disableLocalStorage`, `boot.ts:189-190`).
- Loki (Open Games main) has the same logic hand-written: `games/house-of-loki/src/main.ts` `EJS_beforeStart` writes `/data/saves/mGBA/<rom>.srm` via
  `manager.FS.writeFile`. `game.ts:145-151` serializes `{saveSchemaVersion:1, data}`. The tuning editor reads and writes the ROM's v6 SRAM layout (`src/tuning.ts`).

### 1.3 Filesystem engines: the "virtual filesystem save" helper already exists
`packages/sdk/src/external/storage.ts` + `storage/memfs.ts` (on main; documented in `skills/gm-input/references/external-game-adapter.md` §Scoped saves):
```ts
adapter.storage = { config: { saveSchemaVersion: 1, compatibility: {...},
  memfs: { root: '/home/web_user/love/<identity>', files: ['the main save file', 'the options file'] } },
  beforeCapture?(), canCapture?() }
// in start(): context.storage.attachMemfs(Module.FS)   // "after filesystem initialization and before invoking native main"
```
- `createMemfsStorage(root, paths, limit)`: restore before attach is held as `pending` and written on `attach`. Restore after attach replaces with rollback.
  Capture reads only the declared files. Symlink, non-dir parent, traversal and Windows-reserved names are rejected (`isPortableRelativeFile`). The `ExternalMemfs` interface is
  `lstat/isFile/isDir/mkdir/rmdir/readFile/writeFile/unlink`, which matches Emscripten `FS`.
- Session order (`external/boot-session.ts`): `storage.empty()` is the baseline, then `boot()` with startup hold, then host `save.restore` → `restoreAsync` (only while
  `!session.started`, `boot-module.ts:50`), then `begin()` → `adapter.start(context)`. `serializeAsync` = `beforeCapture()` + `storage.capture()`.
- Manifest effects (`external/boot-manifest.ts`): forces `saves: true, manualSaveSlots: false`, `saveSchema`, `importedSave`. **Auto slot only. Loading
  a different save needs a restart** ("Restart the imported game to restore this save"). No thumbnails follow from this.
- 2630 §Storage redirect specifies exactly this (Emscripten FS row: "Mount MEMFS before native main … Capture after the runtime's native checkpoint").
  #2703 (`shim-emscripten`) is the planned owner of "mount and seed MEMFS from the host snapshot, then `callMain`". Not built.

**What love.js needs (unverified, check against the pinned love.js build):** love.js mounts IDBFS at the LÖVE save root and calls `FS.syncfs` from its
player/`preRun`. The adapter must (1) skip the IDBFS mount and its `syncfs` so the root stays MEMFS (a frame-local, opaque-origin IDB would leak or vanish),
(2) call `attachMemfs(Module.FS)` in `Module.preRun` after `mkdir -p` of the identity dir, before `love.load` reads the main save file
(the first LÖVE game (game source), and (3) request a checkpoint when the first LÖVE game writes. `save()` calls `love.filesystem.write('the main save file',…)` (game source), and options are written at (game source).
A JS-side FS write observer (`FS.trackingDelegate.onCloseFile`, or a wrap of `FS.close`) → `host.events.emit('checkpoint')` gives near-immediate cloud saves.
Without it the 30 s interval, pause and hidden writes still apply. `beforeCapture` is a no-op because LÖVE writes synchronously into MEMFS.

## 2. Controller / input

### 2.1 Host model
- Manifest `inputs.actions` (`button|axis|stick`), `inputs.controls.<set>` = `{ layout: stick|two-stick|dpad|tap, stick, buttons[{action, icon, label, behavior}], kind?: 'pointer', pointer? }`
  (`packages/contracts/src/input.ts`), `touchGroups`, `controlBindings` (KeyboardEvent.code → action), `controlReservedKeys`.
- One host poller: `packages/host/src/gamepad.ts` `GamepadPoller`, `gamepad-mapping.ts` `defaultGamepadMapping`, profiles in `input-profile.ts`
  (`INPUT_PROFILES`: miyoo, deck, rg35xx, trimui, generic). `frame-pointer.ts:12` `frameCapabilities` advertises `host.externalGamepadMappings`,
  `host.pointerControls.v1`, `host.textEntry` and `haptics`. Pause and menu-resume come from `host.pause` + `host.menuResume` (`apps/web/src/features/editor/frame.ts:479`).
- Frames arrive as `ActionFrame {tick, source, playerIndex, actions, cancelPending?}` via `runtime.attachInput` / `onStep`.
- Touch overlay ownership: `packages/host/src/overlay.ts` `TouchOverlay` renders the active set. The game switches sets with `host.controls.set({layout, badges, disabled})`.
  In-game prompts use `host.controls.glyph(action) → {icon, svg}` (`game-runtime.ts:200-211`). `setHostPauseVisible`, `back.set/on` and `textEntry.open` are also on `HostApi`.
- External adapter (`external/input.ts`): `ExternalInput { bindings: Record<action, (value, player)=>void>, disableNativeReaders(): restore, release(), pauseAction?, gamepad?: Record<layout, Record<action, 'a'|'b'|…|'dpad'|'leftStickX'…>> }`.
  Validation requires every action to be bound and Start to be reserved for `pauseAction`. `boot-input.ts:99-106`: **Escape always opens the host pause** when the host supports it
  (captured on `window`, `stopImmediatePropagation`). The SDK keyboard mapping runs on the attached canvas. Native canvas pointer and touch gestures are preserved.
- Policy (2629/2630, Kevin `controller-layer`/`controller-icons` prefs, #1394): OGM is the only on-screen controller. Native pad polling or double delivery is a conformance failure
  (`packages/sdk-conformance`, `gm-verify` `registerShimConformance`).

### 2.2 Loki
`shim-mgba/keypad.ts` maps actions to libretro IDs `{b:0, select:2, start:3, up:4, down:5, left:6, right:7, a:8, l:10, r:11}`. The `move` stick folds to 8-way (deadzone 0.3).
`host-input.ts` swallows START → `requestPause()`. On `gm-menu-resume` it pulses START for 6 ticks. Edges go through `gameManager.simulateInput(0, id, v)`. EmulatorJS's own key, pad and touch UI are
patched out at stage time. Loki's manifest declares `gameplay` (stick plus Shoot/Bomb/Dash/Respin) and `menu` (dpad plus Confirm/Back) sets, and `controlBindings` arrows/X/Z/A/S/Enter/Backspace.

### 2.3 the first LÖVE game (keyboard plus its own touch UI)

### 2.3 A keyboard-and-own-touch-UI game

Game-internal details moved to the private game repo's tracking issue. Generic rule: feed host actions as synthetic keys, mask physical pads, hide only the game's own movement stick and keep its tap UI, pinch and drag (`docs/reference/external-game-adapter.md`).

## 3. Pause / lifecycle / audio / viewport

### 3.1 Pause menu and resume
Host-owned menu: `apps/web/src/routes/game/PlatformHud.tsx` has pages for Controls, Saves (manual slots), Settings and Credits (`:348-371`). The SDK receives `lifecycle.pause`/`lifecycle.resume` and
`navigation.menuResume` (`frame.ts:266,934`; SDK dispatches `gm-menu-resume`). External adapter: `instance.pause()` → `session.release()` + `adapter.pause()`. Resume re-enters
`resumeEngine()`. `pauseAction` gets a bounded Start press after menu close (`flushMenuResume`). Contract (`shim-standard.md`): freeze ticking and audio, clear held input, no catch-up tick.
The pause probe `adapter.state()` → `{tick}` is required by conformance in test builds.
- Loki: `createPlaybackGate` (`emulator.pause()/play()`), `startGate.paused`, input release. START is resumed by pulse.
- the first LÖVE game (love.js): pause with `Module.pauseMainLoop()` / `resumeMainLoop()` (Emscripten main-loop API; love.js uses `emscripten_set_main_loop`, unverified) plus suspend of the OpenAL
  `AudioContext`. Clamp `love.update` dt on resume: the first LÖVE game already caps `dt` at 0.035 (game source), so no catch-up. Duplicate menu: the first LÖVE game's `D.quickMenu`/Settings are game menus.
  Hide only duplicated items (volume if present). the first LÖVE game's `love.focus(false)` saves and resets touch (`3044-3052`). That matches host pause if the adapter forwards blur.

### 3.2 Audio and iOS unlock
- The host owns iPhone/iPad audio (`hostOwnsGameAudio()`, `apps/web/src/features/editor/frame.ts:1101`). The games host injects a mirror of the frame's Web Audio graph into the app's unlocked context
  (`packages/host/src/audio-output.ts`). The allow-list denies `createScriptProcessor` and media-element sources. PCM `AudioBuffer`s are replayed via a `'pcm'` op (`:255-259`).
- SDK: `AudioUnlock`, `GM_PAUSE_EVENT` (`sdk/src/audio/unlock.ts`). External: `createImportedAudio(audio, {kind:'pcm'|'media'|'worklet'})` (`external/audio.ts`) is a bounded scheduler for
  runtimes the mirror cannot carry.
- Loki: `createVolumeGate` → `emulator.setVolume`. EmulatorJS audio passes through the mirror. The mGBA shim declares Emscripten and WebGL.
- the first LÖVE game: LÖVE audio → Emscripten `library_openal.js` → `AudioBufferSourceNode`s with PCM buffers on one `AudioContext`. This *should* be mirror-compatible: no ScriptProcessor for playback. Unverified,
  and it needs the iPhone device pass that 2630 mandates. Volume and mute: set the AL context master gain (`AL.currentCtx.gain`) from `settings.volume`/`mute`. This is the 2631 OpenAL bridge
  plan ("Map the host's effective gain to the listener gain"), and it is generic.

### 3.3 Viewport / whole-pixel scaling
- `HostApi.viewport.current()/onChange` → `Viewport {w,h,dpr,safe{top,right,bottom,left},orientation}`. Manifest `presentation {orientation, minLogical, fit:'fixed'}`.
- Generic helper: `fitIntegerPixels(canvas, logical)` (`sdk/src/core/integer-pixels.ts`, exported from `@gm/sdk/core`). It floors the device-pixel scale and hides the canvas if it is below 1.
- Loki (#1519): `shim-mgba/viewport.ts` `fitViewport(view, touch, screen, controls)`. It does a whole-device-pixel fit inside the safe area, reserves `TOUCH_ROW_PX = 140` on coarse pointers, and uses a compact landscape
  fit between sticks (`LANDSCAPE_CONTROL_GUTTER_PX 140`, `LANDSCAPE_ACTION_ROW_PX 88`) when every set is stick or dpad. Optional `canvasSizing:'css-dpr'`.
- the first LÖVE game: it does its own letterbox in Lua (`transform()` → `D.Screen.measure(... VW=320, VH=180)`, (game source) and reads `love.window.getSafeArea`. The adapter only needs to size the
  love.js canvas to the **safe rect minus the host-control clearance** and dispatch `resize`, so LÖVE gets `love.resize`. The touch-clearance math is Loki's `fitViewport` minus the
  integer-scale part. the first LÖVE game's internal scale is its own.

### 3.4 Boot / first frame
External: `start(ctx)` → `ctx.progress({phase, loaded, total, cachedBytes})` during the `.data`/`.wasm` download. `ctx.firstFrame()` comes after the first real draw. `ctx.renderedFrame()` follows each
draw (screenshots and thumbnails). Wrap `requestAnimationFrame` or the Emscripten main-loop runner to call both. Loki does the same through `observeFirstFrame`. 2629 requires ready only after an actual rendered frame.

## 4. Editor, catalogue card, credits, rights

- `gm.manifest.json` (Loki as the reference import): `id, sdk, title, loading{landscape,portrait}, description, genres[], tags[], dimension, view, capabilities[], inputs{actions, controls, touchGroups},
  presentation, palette, tools, gizmos, saves, overrides{aliases,retired}, playArea, logoInArt, controlBindings, editorPanels`. External adapters must add `capabilities: ['external-game']`
  (the SDK also adds `no-snapshot`, `external-state-probe` in test builds). The catalogue tile uses title, description, genres, tags and loading art.
- Credits: the build generates `CREDITS.md` and publishes `credits.json` from `assets.lock.json` plus optional `code-credits.json` (`docs/reference/credits.md`; `gmBuildArtifacts` in `@gm/sdk/vite`).
  Build output needs `index.html, manifest.json, design/design.json, credits.json`. The host shows them under pause **Credits**.
- Rights: the standalone template emits `RIGHTS.md` (`game-repo-template/src/repo.ts:100`). Loki's RIGHTS.md records family permission. Lock entries need `license`,
  `rights{uses,audience,redistribution,attribution}` and `credit` (`LOCK_FIELDS`/`RIGHTS_FIELDS`, `repo.ts:111-112`). the first LÖVE game ships `ART-CREDITS.md`, `CDLA-Permissive-2.0.txt` and `MAP-DATA.txt`.
  These must become lock entries and `code-credits.json` rows (love.js and LÖVE licences included).
- Editor: the external adapter **forces an empty editor** (`boot-manifest.ts`: `controls: [], editorPanels: [], palette/tools/gizmos empty`; `applyDesign: () => 'live'`). Loki's tuning panel
  (`editorPanels[tuning]` with 9 controls and 2 actions, `designSchema`, `applyDesign` writing SRAM) works only because shim-mgba builds its own `GameModule` (`MgbaGameConfig.designSchema/controls/panels/applyDesign/editorAction`).

## 5. Classification

### (a) Reusable as-is
- Save transport end to end: `ogm-imported-v1` binary route, SQLite revisions, quotas, lease, app Outbox offline queue, `SaveSlotsSheet`. No changes needed.
- `createExternalStorage` MEMFS backend (`attachMemfs`, declared files, 4 MiB/256-entry limits, rollback, compatibility check). It is exactly the first LÖVE game's the main save file + the options file case.
- `bootExternalGame` lifecycle: startup hold → restore → `start`, pause/resume/release, Escape → host pause, `pauseAction` menu resume, first-frame/load reporting, settings and viewport hooks, `state()` probe, conformance runner (`gm-sdk check`).
- Host overlay, `host.controls.set/glyph`, `host.textEntry`, `host.back`, the GamepadPoller and profiles, `host.externalGamepadMappings`.
- iOS host audio mirror (subject to device verification), `fitIntegerPixels`, credits/lock pipeline, standalone repo template files, `ImportedSaveCompatibility` versioning.

### (b) Generic core additions (Loki also benefits) — candidate tickets
1. **`shim-emscripten` runtime pieces (#2703 scope, build the subset first):** main-loop pause/resume latch, OpenAL suspend and master gain from `PlayerSettings`, `preRun` MEMFS attach hook, first-frame
   wrapper around the Emscripten main-loop runner, `navigator.getGamepads` mask. the first LÖVE game needs no C bridge (prebuilt love.js). Loki/EmulatorJS is also Emscripten. Its
   `EJS_beforeStart` FS write is the same "seed FS before main" seam, so a later shim-mgba refactor could reuse it. *M.*
2. **Shared "action → DOM key edge" synthesizer** lifted from `shim-jsloop/input.ts` into shim-core or external (bindings `{action, code, key}`, stick → 4/8-way keys, release on pause/blur/cancel,
   block-until-release across pause, trusted-event filter). jsloop, love.js and any DOM-keyboard engine reuse it. *S.* Loki: no direct use (libretro edges), but the stick→8-way fold in `keypad.ts` should share the
   same helper. *S, optional.*
3. **FS write → checkpoint observer** in the external MEMFS backend (opt-in `checkpointOnWrite`), so file-based engines save promptly. Loki's 1 s SRAM poll is the same idea and could move onto it later. *S.*
4. **Generalize `fitViewport` (Loki #1519 touch-clearance and safe-area fit) into shim-core** with an option for "integer scale" vs "fill, engine scales". Loki keeps its behaviour and the first LÖVE game uses fill mode. *S.*
5. **Editor surface for external adapters:** let `ExternalGameAdapter` optionally supply `designSchema/controls/panels/applyDesign/editorAction` (today forced empty). This is a precondition for ever
   moving Loki onto `bootExternalGame` (unifying the three players) and for the first LÖVE game tuning (e.g., start money, day). *M.* Not needed for the first LÖVE game v1.
6. **Manual slots for imported games via restart-restore** (today `manualSaveSlots:false`, `canRestoreNow:()=>!started`): Load = reload the frame with the chosen slot as startup restore, and
   thumbnails then come for free. Loki (auto-only today) gains slots too. *M.* Not needed for the first LÖVE game v1.
7. Conformance fixture: a minimal love.js "hello" fixture (asset-free) in `gm-verify` exercising key synthesis, MEMFS restore before `love.load`, pause freeze and OpenAL mute. *S–M.*

### (c) the first LÖVE game-specific adapter work (in the game repo; shim-style, PR-able upstream where Lua)

Moved to the private game repo's tracking issue (game-internal details).

### Rough effort
Core (b1–b4, b7): ~1.5–2.5 weeks of focused work (b1 dominates). the first LÖVE game (c1–c4, c6–c7): ~1–1.5 weeks. Optional b5/b6/c5: +1–2 weeks.
Loki itself needs **no change** for the first LÖVE game. The 1855 reconcile (21 commits behind) stays a separate, prerequisite-free track.

## 6. Open risks to verify in the spike's first hour
- The love.js fork and version (Davidobot 11.x compat vs release) determine the save path, the IDBFS mount site, `pauseMainLoop` availability, whether SDL accepts untrusted key events, and threads
  (use the non-threaded build; threaded needs COOP/COEP isolation per `shim-mgba.md` §WebAssembly).
- The games-host CSP forbids `eval` and `blob:` scripts (`shim-mgba.md` §Hosting). love.js's loader and `.data` loader may need the same stage patches as EmulatorJS.
- An opaque-origin frame plus Emscripten `IDBFS` would throw or not persist, so it must be disabled, not merely ignored.
- Escape is host-reserved, so the first LÖVE game's many `escape` paths depend on the `back` button mapping. Keyboard players lose Escape-as-back unless `Backspace` is bound to `back`.
