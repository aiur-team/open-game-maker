# E1 — LÖVE (love2d) on the web: love.js state of the art and Emscripten hook points

Researched 2026-12-15. Method: web search plus direct inspection of shallow clones of the public repos
(Davidobot/love.js, 2dengine/love.js, Davidobot/love `emscripten` branch, Emscripten docs source).
Claims marked **[inspected]** come from reading the shipped JS/WASM/Lua in those clones; **[unverified]**
means no primary source was found. Several doc hosts (emscripten.org, developer.mozilla.org,
docs.wavedash.com) were not reachable from this session, so their docs were read from the GitHub source
or only via search snippets.

## 1. Bottom line

- LÖVE **11.5 is still the latest stable LÖVE** (released 2023-12-03). No 12.0 release exists yet
  [S1][S2]. An 11.5 game is the right target, and the 11.5 web runtimes are the ones to use.
- There are two usable 11.5 web runtimes. Both are MIT, both are Emscripten ports of LÖVE built on PUC Lua 5.1
  (no LuaJIT):
  1. **Davidobot/love.js** (npm `love.js`). This is the classic packager CLI (`npx love.js game.love out -c`). 11.5 support was
     merged 2024-05-13, built with **emsdk 2.0.0** [inspected][S3]. It has been quiet since then (last commit 2024-05).
     It ships a *release* build (pthreads, needs COOP/COEP) and a *compat* build (`-c`, no pthreads; the README
     warns of "dodgy audio") [S3].
  2. **2dengine/love.js**. This is a drop-in *player* (`player.js?g=game.love`) that runs a `.love` directly with no
     build step. It is actively synced (last commit 2026-10-25), supports 11.5 only, and ships a single
     **non-pthreads** `love.wasm` (4.7 MB) + `love.js` glue (450 KB) + two Lua "normalize" shims [inspected][S4].
     The repo's commits are binary "Sync" drops. The README says source is on GitHub, but the LÖVE
     fork source used for the wasm was not located **[unverified]**.
- **Recommendation for an iframe-hosted shell: use a non-pthreads (compat-class) build.** Threads require
  the *entire frame chain* to be cross-origin isolated (top-level COOP `same-origin` + COEP `require-corp`, plus
  `allow="cross-origin-isolated"` on the iframe) [S5][S6]. That would force the platform shell itself into
  COEP, which then blocks every cross-origin subresource lacking CORP/CORS (CDN images, avatars, auth
  popups via COOP) [S7]. itch.io tried applying these headers globally and **rolled back** because it broke
  games. It now offers them only as an opt-in experiment, and Safari/Firefox reports there are mixed [S8].
- Note: the 2dengine README *says* COOP/COEP are needed, but its 11.5 glue contains **no** `SharedArrayBuffer`,
  `Worker` or pthread code [inspected]. The headers are therefore not technically required for that build. It
  does need CSP `'unsafe-eval'` (its README says so), because the glue and the Lua→JS bridge use `eval` [S4].

## 2. Compatibility / limitations checklist (11.5 web builds)

| Area | Finding | Source |
|---|---|---|
| Lua VM | PUC **Lua 5.1** strings in both wasm builds. No LuaJIT, so **no `ffi`, no `jit.*`**. 2dengine: "games run slower ... since love.js does not take advantage of LuaJIT". Any game code using `require "ffi"`, `jit.status`, or the LuaJIT `bit` library must be guarded or shimmed (check `bit` presence at runtime; not confirmed in the build) | [inspected][S4] |
| Threads (`love.thread`) | Only in the pthreads build (needs cross-origin isolation). Compat/2dengine: avoid `love.thread` | [S3][S5] |
| Shaders | GLSL ES rules: no implicit int→float (`color / 2` fails, `/ 2.0` works). Differences on Android. Firefox depth buffer needs `t.window.depth = 16` | [S3][S9] |
| Audio | Emscripten's built-in OpenAL→WebAudio. The LÖVE fork `#ifndef`s out OpenAL **EFX (Effect/Filter)**, so `love.audio.setEffect`/filters are unavailable. The compat build has a history of choppy audio (#2 "playback stops after ~1 s", closed) | [inspected Davidobot/love src/modules/audio/openal/*.h][S3][S10] |
| Audio unlock | The glue registers `autoResumeAudioContext` on `keydown`/`mousedown`/`touchstart` on `document` and `#canvas`, `{once:true}`. On iOS a host-level gesture in the **parent** frame does not unlock the iframe's AudioContext. The shell must forward a gesture *into* the iframe, or the iframe must catch the first tap itself. Older WebKit reports say `touchend` (not `touchstart`) is the reliable unlock event, so test on device | [inspected][S11] |
| Filesystem / saves | See §3. The save dir is `/home/web_user/love/<identity>` (IDBFS). Persists only when `FS.syncfs(false)` runs | [inspected] |
| `io.open` | Writes via `io.open` are *not* in the LÖVE save dir and were lost on reload. Use `love.filesystem.*` (issue #75) | [S10] |
| Missing-file reads | `love.filesystem.read/load` on a non-existent path can crash/abort (#9, #96 open). 2dengine's `normalize1.lua` wraps `read`/`newFileData` to return `nil, err` | [S10][inspected] |
| Memory | Davidobot `-m` sets the initial heap (default 16 MB). Growth works, but a large-enough initial heap is still needed. 2dengine sizes `INITIAL_MEMORY = min(4×package + 20 MB, deviceMemory)`. iOS Safari kills/reloads WebGL-heavy pages under memory pressure with no JS-visible error. Reported ceilings are about 1.5 GB (iPhone 12 Pro) and about 3 GB (iPhone 15 Pro) **[unverified, anecdotal]** | [S3][inspected][S12] |
| Keyboard on Safari | Open issue #114 (2025-12): Safari 26.x delivers arrow keys as `kp2/kp4/kp6/kp8`. Workaround: remap in Lua. **Relevant to any host that injects synthetic arrow keys** | [S13] |
| Mouse lock | `setGrabbed`/`setRelative` need a click on the canvas first | [S3] |
| Fullscreen | Must come from a user gesture. Safari fullscreen did not resize the canvas (#3, closed) | [S4][S10] |
| Gamepad | Glue includes Emscripten's Gamepad API bindings (`emscripten_sample_gamepad_data`, `gamepadconnected`), which feed SDL2 joystick. Whether the browser's "standard" mapping maps into LÖVE's `love.gamepad*` callbacks cleanly **[unverified]**. Plan to test, or have the host map gamepad→keys | [inspected][S14] |
| Touch | SDL2 touch events are wired (`touchstart` handlers present). `love.touch*` callbacks are expected to work **[unverified on device]** | [inspected] |
| Private browsing | Firefox private mode fails to load (#78, IndexedDB) | [S10] |
| Clipboard, LuaSocket | Restricted / unavailable | [S4] |
| Download size | Runtime about 4.7 MB wasm + 0.45 MB JS (2dengine), plus the `.love`. Wavedash docs cite about 10–15 MB total runtime **[search snippet only]** | [inspected][S15] |

## 3. Saves: exactly when IDBFS persists (the key cloud-save integration point)

- **Davidobot release + compat glue** [inspected]: at startup it `FS.mkdir("/home/web_user/love")`,
  `FS.mount(IDBFS, {}, "/home/web_user/love")`, then `FS.syncfs(true, …)` (populate from IndexedDB) behind a run
  dependency. The **only** write-back is `window.addEventListener("beforeunload", () => FS.syncfs(false, …))`.
- **2dengine glue** [inspected]: mounts IDBFS at `$HOME` (`/home/web_user`). Write-back happens only inside
  `Module.exit()` (`FS.syncfs(false, …)` and then cancel the main loop). `player.js` calls `Module.exit` from `onbeforeunload` and
  comments: *"This is not reliable, since async operations are not allowed at this point."*
- LÖVE's save path on the Emscripten build: `getAppdataDirectory()` falls to `getUserDirectory()` = `/home/web_user`,
  `LOVE_APPDATA_FOLDER "love"`, so the save dir is **`/home/web_user/love/<identity>`** (fused games:
  `/home/web_user/<identity>`) [inspected Davidobot/love src/modules/filesystem].
- Neither build mounts with `autoPersist: true`. Both glue files predate it (string absent) [inspected]. Current Emscripten
  documents `autoPersist` as the way to avoid manual `syncfs` [S16].
- **Implication:** sync on `beforeunload` is lossy on mobile and inside iframes. An iframe being torn down by the
  host or iOS backgrounding the tab may never fire it, and IndexedDB writes are async anyway. A host shim
  must drive persistence itself:
  1. On `visibilitychange→hidden`, `pagehide`, host "pause", and after detected writes, call `FS.syncfs(false)`.
  2. For **cloud saves**, read the save tree directly from the in-memory FS (`FS.readdir/readFile` under
     `/home/web_user/love/<identity>`), upload it, and on boot write it back *before* `main.lua` runs (after the
     IDBFS populate). This works without touching game code.
  3. FS exposure: 2dengine sets `Module.FS = FS` and `Module.Browser = Browser`. Davidobot's build only exports
     `Module.FS_createDataFile/FS_createPath/FS_unlink/...` and **not** `FS` itself. MrcSnm's Love.js-Api-Player
     needs an extra `globalizeFS.js` step for Davidobot builds for exactly this reason [inspected][S17].

## 4. Emscripten hooks available to a host shim

| Need | Davidobot build | 2dengine build | Notes |
|---|---|---|---|
| Pause/resume main loop | `Module.pauseMainLoop()` / `Module.resumeMainLoop()` exported | Not exported. Use `Module.Browser.mainLoop.pause()/resume()` | Emscripten main loop is rAF-driven (`fps<=0`). LÖVE calls `emscripten_set_main_loop_arg(..., 0, 1)` [inspected][S18] |
| Hard stop | n/a | `Module.exit(0)` (syncs FS then cancels loop) | [inspected] |
| Sync FS | needs `FS` exported | `Module.FS.syncfs(false, cb)` | [inspected] |
| Resize canvas | `Module.setCanvasSize(w,h)` | `Module.Browser.setCanvasSize` (via Browser) | LÖVE also responds to window resize through SDL [inspected] |
| Keyboard injection | Dispatch DOM `KeyboardEvent`s on `window`/canvas (SDL2's Emscripten backend listens to DOM key events) | same | Mind Safari's arrow→kp mapping (#114) [S13] |
| Lua↔JS bridge | Add MrcSnm Love.js-Api-Player (console-hook + IDB/FS polling) | **Built-in**: `love.js.eval(js)` via `love.system.openURL('javascript:…')`. `player.js` intercepts `window.open` and `eval`s, and the result is returned through overridden `window.prompt`/`io.read` | [S17][inspected] |
| Lua injection point (no game edits) | none built in | Custom `boot.lua`: `require("normalize1")` at boot and **`require("normalize2")` immediately before `require("main")`**. Modules are loaded from `/usr/local/share/lua/5.1`, which `player.js` populates. A host can add its own modules or chain them there | [inspected] |

Key consequence: **2dengine's player gives a ready-made, no-patch seam.** The host can (a) pre-require a Lua adapter
module before `main` (wrap `love.filesystem.write`, `love.keypressed`, `love.focus`, and so on), (b) call JS via
`love.js.eval`, and (c) reach `Module.FS`/`Module.Browser` from JS. With Davidobot the same needs a rebuild or
post-processing of the glue.

## 5. Alternatives surveyed

- **rozenmad/love-web-builder**: Emscripten port of **LÖVE 12.0 (main-branch commit, SDL3 Emscripten port,
  "experimental")**, with GLES3 shaders and a `stable` branch for older builds. Wrong major version for an 11.5 game [S19].
- **TannerRogalsky/love.js**: the original (0.10/11.x era), superseded by Davidobot [S3].
- **jiaaro/love.js** and other forks: 11.3-era, stale [S20].
- **Davidobot/love `12.0-development` branch** exists, which suggests 12.x web work, but no release **[unverified]**.
- **Love.js-Api-Player (MrcSnm)**: a JS bridge library on top of Davidobot. Uses a console wrapper and FS/IDB polling. Its limitations:
  some sites block console wrapping, and calls are async [S17].
- **Wavedash** (a web game portal) documents LÖVE support using the 2dengine-style 11.5 player with `lua/normalize*`
  files. This is evidence that portals standardise on the player approach **[search snippet; docs host unreachable]** [S15].
- **How itch.io LÖVE web games are built**: almost always the Davidobot `love.js -c` compat build, because itch.io does not
  send COOP/COEP by default (its SharedArrayBuffer support is opt-in and experimental) [S3][S8].

## 6. Implications for the platform shim (for the spike)

1. Standardise on **one** vendored 11.5 runtime. The 2dengine player is the better host fit: no pthreads, `Module.FS`
   exposed, a boot-time Lua injection hook, and a built-in eval bridge. Pin by content hash, because the repo ships binary "Sync"
   drops with no tags.
2. Do **not** require cross-origin isolation in the shell. If threads are ever needed, isolate only a dedicated
   game origin and test Safari.
3. Persistence must be **host-driven** (`syncfs` on pause/hidden/periodic). Cloud saves = snapshot of
   `/home/web_user/love/<identity>`. This is game-agnostic, so it works for any LÖVE game.
4. Pause = `Browser.mainLoop.pause()`, then emit a synthetic `love.focus(false)` via the Lua adapter so
   game timers/audio pause correctly. Audio may need `love.audio.pause()` through the bridge.
5. Input normalisation by key injection must account for Safari's kp-code quirk. Prefer mapping in the Lua adapter.
6. Audio unlock: first user tap must land in the iframe (or forward via `postMessage` and call `ctx.resume()` inside
   the iframe within the same gesture; cross-frame gesture propagation is not guaranteed **[unverified]**).
7. Audit the game for `ffi`/`jit`, `love.thread`, `io.open`, EFX audio, and implicit-int GLSL.

## Sources
- [S1] LÖVE releases (11.5 latest, 2023-12-03): https://github.com/love2d/love/releases
- [S2] LÖVE 12.0 wiki ("currently not released"): https://www.love2d.org/wiki/12.0 (search snippet)
- [S3] Davidobot/love.js README + repo (inspected clone): https://github.com/Davidobot/love.js
- [S4] 2dengine/love.js README + player.js + 11.5 glue (inspected clone): https://github.com/2dengine/love.js
- [S5] web.dev, COOP/COEP & iframes (`allow="cross-origin-isolated"`): https://web.dev/articles/coop-coep
- [S6] web.dev, Why cross-origin isolation: https://web.dev/why-coop-coep/
- [S7] MDN, COEP header: https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Cross-Origin-Embedder-Policy
- [S8] itch.io forum, SharedArrayBuffer support thread: https://itch.io/t/2025776/sharedarraybuffer-enabled
- [S9] Khronos GLSL ES 3.20 spec (no implicit conversions), cited in [S3]: https://www.khronos.org/registry/OpenGL/specs/es/3.2/GLSL_ES_Specification_3.20.pdf
- [S10] Davidobot/love.js issues (#2, #3, #9, #75, #78, #96): https://github.com/Davidobot/love.js/issues and https://github.com/Davidobot/love.js/issues/75
- [S11] iOS web-audio unlock reports: https://www.holovaty.com/writing/ios9-web-audio , https://bugs.webkit.org/show_bug.cgi?id=149367
- [S12] iOS Safari memory: https://bugs.webkit.org/show_bug.cgi?id=300782 , https://www.catchmetrics.io/blog/deep-dive-ram-internals-webkit , https://groups.google.com/g/emscripten-discuss/c/eKKLzvbGOpY
- [S13] Davidobot/love.js #114 (Safari arrow keys → kp codes): https://github.com/Davidobot/love.js/issues/114
- [S14] LÖVE love.joystick wiki: https://www.love2d.org/wiki/love.joystick
- [S15] Wavedash LÖVE engine docs (search snippet only): https://docs.wavedash.com/engines/love2d
- [S16] Emscripten Filesystem API (IDBFS, autoPersist, syncfs), docs source: https://github.com/emscripten-core/emscripten/blob/main/site/source/docs/api_reference/Filesystem-API.rst
- [S17] MrcSnm/Love.js-Api-Player: https://github.com/MrcSnm/Love.js-Api-Player
- [S18] Emscripten emscripten.h docs (main loop, pause/resume), docs source: https://github.com/emscripten-core/emscripten/blob/main/site/source/docs/api_reference/emscripten.h.rst
- [S19] rozenmad/love-web-builder: https://github.com/rozenmad/love-web-builder
- [S20] jiaaro/love.js: https://github.com/jiaaro/love.js
- Davidobot/love (LÖVE fork, `emscripten` branch, inspected): https://github.com/Davidobot/love/tree/emscripten
- WebKit Safari 15.2 COOP/COEP + SAB: https://webkit.org/blog/12140/new-webkit-features-in-safari-15-2/
