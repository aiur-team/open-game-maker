# External games: browser/WASM runtime family (#1385)

Research, 2026-12-10. OGM core main at `0a91461289d1a1d6b8a28623160467ec277bf743`. Docs only: no code, header change,
fork, build, adapter or ticket comes from this page.

**Status.** External-game work is still research-only (Kevin, 2026-11-26: "save the rest in tickets though, just park
them"). Kevin listed #1385 as P4 research on 2026-12-10. This page does not unpark #1378–#1391 or pick a game.

**What this page answers.** IMP-08 in the 11-26 context dump (§8 "Browser support and shared runtime", §9 IMP-08 row;
`docs/research/2026-11-26-armor-voice-external-games/context-dump.md`, `research` branch). The acceptance it names:
"Chosen official/community port starts and stops under real OGM CSP; unsupported browsers receive an honest message; no
orphan workers/audio after exit." So this page covers the runtime layer under every WASM game: which browser features a
build may need, which of them OGM's frame gives today (on iPhone first), how to check them before a long download, how
isolation for threads could work, how workers behave in OGM's sandboxed frames, and how a runtime is torn down.

**What it does not cover.**

- The per-family seam comparison (mount, pause, input, audio, saves) and the list of host gaps are #1377
  (`docs/research/2026-12-10-external-games-integration-families.md`, PR #2414). Its §5.2 (threads) and §5.3 (iPhone
  audio) point here. This page goes one level deeper on §5.2 and only cross-links §5.3.
- How to play each original game is #1376 (PR #2413).
- Build recipes, toolchain pins and licences are #1379. Binary and async saves are #1386.
- Per-game viability is #1387 (Unciv, Freeciv) and #1388 (Luanti). Those docs are being written in parallel. This page
  gives them a shared feature vocabulary and does not judge either game.

**Method.** OGM was read at the pinned commit. Browser support comes from two public datasets, pulled on 2026-12-10:
the WebAssembly feature table (`WebAssembly/website` `features.json`) and MDN browser-compat-data 8.1.13. Behaviour
comes from MDN reference pages and the Emscripten sources and docs on `main` (all listed in [Sources](#sources)). Nothing
was built or run, and no iPhone was available. Labels: **fact** (read in code or a dataset), **proposed** (a
recommendation, not decided), **open** (Kevin or an engineering spike decides), **pending evidence** (needs a run in the
real frame on a real device).

## 1. Answer in one screen

1. **Single-thread WASM already runs in OGM's frame on every target browser, iPhone included.** The games host sends
   `script-src 'self' 'wasm-unsafe-eval'` and `worker-src 'self' blob:`, serves `.wasm` as `application/wasm`, and
   serves precompressed `.br` files (`packages/contracts/src/game-headers.ts`, `services/games-host/src/mime.ts`,
   `services/games-host/src/server.ts`). The mGBA shim (#1855) proves it with a real Emscripten core. **Fact.**
2. **Threads cannot start anywhere in OGM today, and on iPhone they need the whole app to change.** `SharedArrayBuffer`
   needs a cross-origin-isolated document, which needs COOP and COEP on the app page and on the frame. OGM's app sends
   neither (`apps/web/public/_headers`), and the games host sends COOP but no COEP. Safari has no `credentialless` COEP,
   no `cross-origin-isolated` Permissions-Policy feature and no `Document-Isolation-Policy`. So the only iPhone route is
   `require-corp` on the app itself. **Fact** (headers, compat data). Whether WebKit then isolates OGM's sandboxed,
   opaque-origin frame is **pending evidence**.
3. **Recommended default: single-thread builds first, threads as an opt-in tier, desktop-first.** Most liked Emscripten
   games have a single-thread route (SuperTux, whose Emscripten flags have no `-pthread`, and the community SuperTuxKart
   build in the context dump, which removes threads; DevilutionX and OpenTTD are pending a build).
   Warzone 2100, OpenRCT2 and the Luanti port do not (#1377 §5.2). **Proposed.**
4. **Draft, preview and live frames can only start workers from `blob:` URLs.** Those frames have an opaque origin, and a
   worker script "must be same-origin with the caller's document, or a `blob:` or `data:` URL" (MDN). Emscripten's
   default pthread spawn (`new Worker(new URL(..., import.meta.url))`) throws there. Its `-sCROSS_ORIGIN` flag spawns
   through a `blob:` trampoline instead. Published `/g/` frames are same-origin and work either way. **Fact** (MDN,
   Emscripten source). This is a build-recipe rule for #1379, and it matters even for single-thread engines that use a
   worker (the OpenFront and 3d.city sims).
5. **A browser that lacks a feature should be refused before the download, by name, and never auto-retried.** Today
   every failed start looks the same: "game did not become ready in time", one automatic retry, then "Try again"
   (`packages/host/src/bridge.ts`, `apps/web/src/routes/game/GameScreen.tsx`). **Proposed:** the game declares its
   runtime needs, the app checks the ones it can check before it loads the frame, and the shim checks the rest inside
   the frame and reports a distinct error code.
6. **Exit already tears down workers and audio, because the host removes the frame.** `dispose()` stops the audio
   mirror, closes the bridge and removes the iframe (`packages/host/src/frame.ts`). Removing a document ends its
   dedicated workers and AudioContexts. The open risks are pause (workers keep ticking, #1377) and service workers a
   published game registers itself. **Fact** for dispose; the browser-side cleanup is **pending evidence** as a test.
7. **Memory is the iPhone question nobody can answer from documents.** The Luanti port starts at about 1.875 GiB and
   OpenRCT2 at 2 GiB (#1377 §3.6, §3.7). No public source gives a per-page WebKit memory limit. Measure on a device, and
   map allocation failures to an honest "not enough memory" message. **Pending evidence.**

## 2. What OGM gives a WASM runtime today

| Concern | OGM today (file) | What it means for a WASM build |
| --- | --- | --- |
| Compile | CSP `script-src 'self' 'wasm-unsafe-eval'` (`packages/contracts/src/game-headers.ts`) | `WebAssembly.compile/instantiate(Streaming)` allowed. JS `eval` and `new Function` are not: Emscripten builds need `-sDYNAMIC_EXECUTION=0`, which drops `emscripten_run_script*`, `dlopen` and side modules (`src/settings.js`). **Fact.** |
| Scripts | Same origin only; the sandboxed `/p/ /d/ /l/` policy also names the games origin for WebKit (`services/games-host/src/server.ts` 153–162) | No CDN scripts, no inline scripts, no `blob:` scripts. Loaders that fetch a zip and run JS from `blob:` (OpenRCT2) must be rewritten to load staged files, as `shim-mgba/stage.ts` already does for EmulatorJS. **Fact.** |
| Workers | `worker-src 'self' blob:`; the SDK already starts a `blob:` worker in the frame (`packages/sdk/src/saves/report-frame-encoding.ts`) | Workers allowed. In opaque-origin frames only `blob:`/`data:` worker URLs work (section 4). **Fact.** |
| Fetch | `connect-src 'self' blob: data:`; `Access-Control-Allow-Origin: *` on `/p/ /d/ /l/ /a/` | An engine can fetch its own data files. Module workers (CORS fetch) can load from the games origin. **Fact.** |
| Isolation | COOP `same-origin`, CORP `cross-origin`, no COEP on game files; app `_headers` sends neither COOP nor COEP; frame `allow` is `autoplay *; fullscreen 'none'; gamepad *` (`packages/host/src/frame.ts` 127) | `crossOriginIsolated` is false in every frame, so `SharedArrayBuffer` cannot be shared and pthread builds fail at start. **Fact.** |
| Sandbox | `/g/`: `allow-scripts allow-same-origin allow-pointer-lock`; `/p/ /d/ /l/`: no `allow-same-origin`, plus a CSP `sandbox` directive | Draft frames have an opaque origin: no `localStorage`, IndexedDB or OPFS (#1377 §5.1, #1386), and same-origin worker URLs throw. **Fact.** |
| Transfer | `application/wasm` MIME (`services/games-host/src/mime.ts` 21); precompressed `.br` sidecars, else on-the-fly brotli or gzip (`server.ts` 461–466, 595–611) | `instantiateStreaming` works. Big `.wasm` and data packs should ship a `.br` sidecar so the host does not compress them on every request. **Fact.** |
| Start-up deadline | `ready` within 30 s; every `load.progress` restarts the timer (`packages/host/src/bridge.ts` 263–275, `apps/web/src/features/editor/frame.ts` 354) | A long download is fine if the shim reports progress. A long compile reports nothing on its own, so the shim must keep sending progress while it compiles. **Fact** (timer); compile length on iPhone is **pending evidence**. |
| Failure UI | A fatal bridge error disposes the frame; `ready-timeout`, `first-frame-stalled` and `load-stalled` retry once automatically (`GameScreen.tsx` 374–384) | An unsupported browser today burns a full download, waits 30 s, reloads, and fails again. **Fact.** |
| Exit | `dispose()`: stop audio mirror, gamepads, overlay, viewport, bridge; remove wrapper and iframe (`frame.ts` 186–198) | Workers and audio inside the frame go with the document. Section 6. |
| Offline cache | The games-host service worker is scoped to `/g/` and passes every request through (`packages/host/src/sw/register.ts`, 12-02 runtime research) | Large runtimes are re-downloaded unless HTTP caching keeps them. Caching policy is #1849's decision, not this page's. **Fact.** |

## 3. Browser support for what WASM games ask for

The target order is iPhone (WebKit, which every iPhone browser uses, as the comments in `server.ts` and `frame.ts`
note), then desktop Chrome, then desktop Firefox. Versions are the first release with the feature on by default. "No"
means not shipped (a flag or Technical Preview only counts as no). **Fact** from the two datasets, pulled 2026-12-10.

### 3.1 WebAssembly features

| Feature | Safari / iOS | Chrome | Firefox | Who needs it (from #1377 and the context dump) |
| --- | --- | --- | --- | --- |
| SIMD (128-bit) | 16.4 | 91 | 89 | Common in optimized Emscripten builds; opt-in flag |
| Threads and atomics (the instructions) | 14.1 / iOS 14.5 | 74 | 79 | Every `-pthread` build; but see 3.2, the instructions alone are not enough |
| Bulk memory | 15 | 75 | 79 | Default in recent Emscripten output |
| Exceptions (legacy) | 15.2 | 95 | 100 | C++ games built with `-fwasm-exceptions` |
| Exceptions with `exnref` | 18.4 | 137 | 131 | Newer toolchains; older iPhones lack it |
| Tail calls | 18.2 | 112 | 121 | Some interpreters and functional-language ports |
| GC | 18.2 | 119 | 120 | WASM-GC ports such as BrowserCol (FreeCol), Kotlin/Wasm |
| Typed function references | 18 | 119 | 120 | Comes with GC |
| Memory64 | No (Technical Preview) | 133 | 134 | The community OpenMW (Morrowind) WASM64 port; Safari unsupported, as that port says |
| JSPI | 27 | 137 | 153 | The Luanti port (`-sJSPI`); Asyncify is the fallback that works everywhere |
| Relaxed SIMD | No (flag) | 114 | 145 | Opt-in; a build must not require it |
| Multi-memory | No | 120 | 125 | Rare |

What this means:

- **A build that sticks to SIMD, bulk memory, legacy exceptions and no threads runs on iOS 16.4 and up**, and on every
  current desktop browser. That is a sensible floor for an OGM external-game recipe. **Proposed.**
- **JSPI on iPhone needs iOS 27.** Until most iPhones run it, a game that needs JSPI must be rebuilt with Asyncify
  (Emscripten: "The code size will remain the same" for JSPI; Asyncify grows code but runs everywhere, `asyncify.rst`)
  or stay desktop-only.
- **Memory64 is desktop-only** on every date this page can see.
- `wasm-feature-detect` (Apache-2.0, 1.10.1, about 1.1 KB gzipped, "CSP compatible") checks each of these by validating
  tiny modules. It needs no `unsafe-eval`, so it runs under OGM's CSP. Validation is engine-level, so the app page
  gets the same answer the frame would. **Fact** (README). Using it is **proposed**; vendoring rules are #1379's.

### 3.2 Platform features around WASM

| Feature | Safari / iOS | Chrome | Firefox | OGM frame today |
| --- | --- | --- | --- | --- |
| `SharedArrayBuffer` (needs isolation) | 15.2 | 68 (Android 89) | 79 | Not usable: frame not isolated |
| COOP and COEP `require-corp` | 15.2 | 83 | 79 | Games host: COOP yes, COEP no. App: neither |
| COEP `credentialless` | No | 96 | 119 | — |
| `<iframe credentialless>` | No | 110 | No | — |
| Permissions-Policy `cross-origin-isolated` | No | 88 | No | Not in the frame's `allow` |
| `Document-Isolation-Policy` | No | 137 (Android 146) | No | — |
| `OffscreenCanvas`, `transferControlToOffscreen` | 16.4 | 69 | 105 | Allowed (no CSP rule) |
| `requestAnimationFrame` in a worker | 16.4 | 69 | 99 | Allowed |
| `Atomics.waitAsync` | 16.4 | 90 | 145 | Needs isolation to be useful |
| WebGL 2 | 15 | 56 | 51 | Allowed |
| WebGPU (`navigator.gpu`) | 26 | 144 (Android 121) | 141, partial | Allowed |
| OPFS (`getDirectory`, `createSyncAccessHandle`) | 15.2 | 86 / 102 | 111 | Not in opaque-origin frames; #1386 |
| `AudioWorklet` | 14.1 / iOS 14.5 | 66 | 76 | Runs, but the iPhone mirror cannot rebuild it (#1377 §5.3) |
| `hardwareConcurrency` | 15.4 | 37 | 48 | Allowed; sizes thread pools |
| `deviceMemory` | No | 63 | No | Cannot size memory on iPhone |
| `measureUserAgentSpecificMemory` | No | 89 (needs isolation) | No | Cannot measure memory on iPhone from script |

## 4. Workers in OGM's frames

**Facts.**

- MDN, `Worker()`: the URL "must be same-origin with the caller's document, or a `blob:` or `data:` URL", otherwise
  `SecurityError`. A `data:` worker gets an opaque origin of its own, so its `fetch` is cross-origin even to its own site.
- OGM draft, preview and live frames (`/d/ /p/ /l/`) are sandboxed without `allow-same-origin`, so their documents have
  an opaque origin and no URL is same-origin with them. Published frames (`/g/`) keep the games origin.
- The SDK's report-frame encoder already runs a `blob:` worker inside the frame, so `worker-src blob:` works there.
- A `blob:` worker takes its CSP from the document that made it (CSP Level 3). OGM's policy names the games origin
  beside `'self'` in sandboxed frames, so `importScripts()` or a module `import` of the game's own files from inside
  that worker should be allowed. This is **pending evidence** in WebKit, which already mishandled `'self'` in these
  frames once (`server.ts` 156–160).
- Emscripten pthreads (`src/lib/libpthread.js`): with ES modules it calls
  `new Worker(new URL('<worker>', import.meta.url))`; without them, `new Worker(_scriptName)`. With `-sCROSS_ORIGIN` it
  instead makes a `blob:` URL that runs `import '<main>'` or `importScripts('<main>')`. The setting's own note reads: "If
  the emscripten-generated program is hosted on separate origin then starting new pthread worker can violate CSP rules."
  A `Module.mainScriptUrlOrBlob` override does the same by hand.

**So (proposed, for #1379's recipes and the L1 Emscripten helper in #1377 §6):**

1. Every worker an external game starts must come from a `blob:` trampoline, or the game works when published and
   fails in its own drafts. Emscripten: link with `-sCROSS_ORIGIN`. Hand-written workers (OpenFront `WorkerClient`,
   3d.city `WorkerBridge`): patch the constructor in the fork. The mGBA shim is the precedent for patching a loader at
   staging time.
2. Conformance check: start the build in a `/d/` frame and in a `/g/` frame. Both must reach first frame.
3. `SharedWorker` and service workers are out of scope for games. An opaque origin cannot register a service worker,
   and the host owns caching on `/g/` (#1377 §3.1 already says to strip a game's own service worker).

## 5. Isolation for threaded builds

### 5.1 What isolation needs

A document is cross-origin isolated only if (MDN `crossOriginIsolated`, COEP, Permissions-Policy pages):

- it is served with COOP `same-origin` and COEP `require-corp` (or `credentialless`);
- every document above it in the frame tree is isolated as well, because the top-level page decides the browsing
  context group; and
- the `cross-origin-isolated` permission reaches it. Its default allowlist is `self`, so in Chrome a cross-origin frame
  needs `allow="cross-origin-isolated"`.

Under `require-corp`, everything the isolated page embeds in `no-cors` mode must carry CORP or be loaded with CORS. That
includes the game frame's own document. Emscripten's pthreads doc: pthreads code "will not work in deployed environment
unless these headers are correctly set". The 11-26 dump adds: "A header added only to the game frame is not proof that
SharedArrayBuffer works." **Fact.**

### 5.2 What OGM would have to change

| Layer | Today | Needed for threads | Cost |
| --- | --- | --- | --- |
| App HTML (`apps/web/public/_headers`) | No COOP, no COEP | COOP `same-origin` + COEP `require-corp` on every page that can show a game. The app is one SPA document, so that means every page, or a separate full-page play entry. | Every cross-origin subresource the app loads must pass COEP. `apps/web/index.html` loads Google Fonts CSS and font files cross-origin; the API's media proxy already sends CORP (`services/api/src/artifacts/media-proxy.ts`); every other `<img>`, `<audio>` and embedded `<iframe>` from another origin (review, showcase, title town, audio debug) needs auditing. COOP `same-origin` also cuts any cross-origin popup the app opens; none was found in `apps/web/src`. |
| Game files (`game-headers.ts`) | COOP, CORP `cross-origin`, no COEP | Add COEP `require-corp` | Small, but every published game then runs under COEP, so any `no-cors` load a game makes without CORP breaks. Same-origin files are fine. |
| Frame (`packages/host/src/frame.ts`) | `allow="autoplay *; fullscreen 'none'; gamepad *"` | Add `cross-origin-isolated *` (Chrome); `*` for the same opaque-origin reason as `gamepad *` | One attribute; no Safari effect (Safari has no such permission). |
| Sandboxed frames | Opaque origin | Whether an opaque-origin frame can be isolated in each engine | **Pending evidence.** If not, threaded games run only in published `/g/` frames, and their drafts need a threads-off build. |

### 5.3 Options compared

| Option | iPhone | Chrome | Firefox | Blast radius | Verdict |
| --- | --- | --- | --- | --- | --- |
| A. Single-thread builds only | Yes | Yes | Yes | None | **Proposed default.** Covers SuperTux and the community SuperTuxKart build; likely OpenTTD (no `-pthread` found, #1377 §3.4) and DevilutionX (not checked; pending a build). Unciv (TeaVM) and BrowserCol need no pthreads. |
| B. App-wide `require-corp` + game COEP + frame `allow` | The only iPhone route; whether the opaque frame is isolated is pending | Yes | Yes | The whole app; fonts and every embed must pass COEP | Only when Kevin wants a threads-only game on iPhone. Its own core project. |
| C. App-wide `credentialless` | No | Yes | Yes | Smaller than B | Fails the iPhone-first rule. |
| D. `Document-Isolation-Policy` on the game frame only | No | 137+ | No | Game frame only | A cheap desktop-Chrome experiment; not a product answer. Whether it applies in a sandboxed frame is pending. |
| E. A separate full-page play document for threaded games, isolated | Same as B, for that page only | Yes | Yes | One route; its chrome must load nothing cross-origin | **Proposed fallback** if B's audit is too wide. Costs a full page load when entering play. |

**Proposed decision (engineering, recorded rather than asked):** ship option A as the recipe default. Mark a threaded
build as a separate tier in the game's declaration (section 7). Only start B or E when a specific threads-only game is
unparked and its single-thread route is shown not to exist. This matches #1377 §5.2 and the House of Loki spike, which
avoided EmulatorJS threads.

### 5.4 Threads bring their own costs

Even with isolation, Emscripten's pthreads doc lists costs a shim must plan for. **Fact** (`pthreads.rst`,
`settings.js`):

- **Pool size:** workers made after `main()` starts may not run until the main thread yields. Builds pre-spawn a pool
  (`PTHREAD_POOL_SIZE`: OpenRCT2 120, the Luanti port 22, #1377). Each one is a full worker with its own copy of the
  JS glue. `PTHREAD_POOL_SIZE_STRICT=2` turns pool exhaustion into an error instead of a possible deadlock.
- **Main-thread blocking:** a mutex or join on the main browser thread busy-waits and can deadlock with proxied calls.
  `-sPROXY_TO_PTHREAD` moves `main()` off the page thread. The OGM bridge, input and audio mirror then talk to a page
  thread that does little else, which is good, but every engine call the shim makes (pause, save) becomes a message.
- **Memory growth + threads** makes JS access to WASM memory slow, and code that caches `HEAP*` views can break.
- **Pause:** pausing the page's main loop stops nothing on a pthread. #1377 §3.6 covers this for Luanti.

## 6. Start, stop and exit

What must hold for the IMP-08 acceptance "no orphan workers/audio after exit". Each row names what OGM does now and
what an L1 runtime helper adds.

| Moment | OGM today (fact) | Runtime helper (proposed) |
| --- | --- | --- |
| Before download | Nothing; the frame loads and the game boots | Feature check (section 7). Refuse before fetching the `.wasm`. |
| Download | `load.progress` resets the 30 s ready timer | Report bytes from `monitorRunDependencies` or a streaming fetch. |
| Compile and instantiate | No signal while compiling | Send `load.progress` at least every 10 s while compiling. Catch a `RangeError` or `WebAssembly.Memory` failure and report `runtime-out-of-memory`, not a timeout. |
| First frame | `observeFirstFrame` (generic WebGL, `shim-mgba/first-frame.ts`) | Reuse. |
| Pause | SDK pauses its own clock; cannot stop foreign loops, workers or audio (#1377 §2) | Emscripten main-loop pause, audio suspend, and a pause message to every engine worker (#1377 §3.3, §3.4). |
| Background or app switch | Host away-pause | Same as pause. iOS may also freeze the page; a long worker task must survive a freeze. **Pending evidence.** |
| Exit | `dispose()` stops the audio mirror, gamepads, overlay and bridge, then removes the iframe | Nothing extra is needed for cleanup: removing the document ends its dedicated workers, pthreads and AudioContexts. Optionally call the engine's quit so it can flush a last save first (#1386). |
| Published game's own service worker | Possible on `/g/` (same-origin frame) | Strip it in the fork (#1377 §3.1); a conformance check fails a build that calls `serviceWorker.register`. |

**Test to prove it (proposed):** a Playwright run opens a threaded or worker-using fixture, exits to the library, and
asserts that `page.workers()` drops back to its earlier count, no frame for the games origin is left, and no
AudioContext is still running. Run it in Chromium and WebKit. The repo already has a WebKit Playwright config
(`apps/web/playwright.pause-webkit.config.ts`).

## 7. Declaring and checking runtime needs

### 7.1 Declaration (proposed)

One optional manifest block, read by the app before it loads the frame and by the shim inside it. Field names are
illustrative; the contract is #1380/#1384's to settle with the shim packaging.

```json
"runtime": {
  "family": "emscripten",
  "wasm": ["simd", "bulkMemory", "exceptions"],
  "threads": false,
  "platform": ["webgl2"],
  "memoryMiB": { "initial": 256, "maximum": 1024 },
  "download": { "bytes": 48000000 }
}
```

- `wasm` uses `wasm-feature-detect`'s names, so the check is a lookup, not new code per game.
- `threads: true` means the build needs `crossOriginIsolated`. The app knows whether it can provide that from its own
  headers, so it can refuse at once, with the reason, on a host without isolation.
- `memoryMiB` and `download.bytes` drive two warnings, not refusals: "large download" on a metered or slow link, and
  "may not fit in this device's memory" when the initial size crosses a measured iPhone budget. The budget is **pending
  evidence** (section 8).
- The build recipe (#1379) writes the block from the actual link flags, so it cannot drift from the binary.

The 12-02 runtime research for #1849 proposed that a build manifest declare "any required capabilities" and that the
host "show a bounded launch failure at runtime". This block is the external-game case of that rule, not a second
mechanism.

### 7.2 Two-stage check (proposed)

1. **App, before the frame loads:** validate the declared WASM features and check WebGL 2 or WebGPU and, for
   `threads`, whether the play page is isolated. Validation answers the same in the app as in the frame, because it is
   the same engine. This saves the download on a browser that cannot run the game.
2. **Frame, before the engine loads (in the L1 helper):** re-check what only the frame can see: `crossOriginIsolated`,
   `typeof SharedArrayBuffer`, whether a `blob:` worker starts. On failure, post the bridge `error` envelope with a new
   code (for example `runtime-unsupported`, within the 64-character limit) and a message naming the missing feature.

### 7.3 What the player sees (proposed)

- A distinct, non-retried state for `runtime-unsupported` and `runtime-out-of-memory`. `GameScreen` should not
  auto-retry them, unlike `ready-timeout`.
- Copy names the gap in player words and the route that works, for example "This game needs a newer iPhone (iOS 16.4
  or later)" or "This game runs on a computer for now". It never says "error" or shows a feature id.
- The library can grey out or badge a game the current device cannot run, from the same declaration, before the player
  taps it.

## 8. Device budgets to measure

None of these is in a public document for WebKit. Each is **pending evidence** and belongs to the first viability
spike that runs on an iPhone (#1387 or #1388, whichever runs first), measured inside the real OGM frame:

| Measure | How | Why |
| --- | --- | --- |
| Largest `WebAssembly.Memory` the frame can allocate and keep | Grow in 64 MiB steps until failure or page reload | Sets the `memoryMiB` warning line. The Luanti port's 1.875 GiB start and OpenRCT2's 2 GiB are the first questions. |
| Compile time for a 10, 30 and 60 MB `.wasm` | Time `compileStreaming` from first byte to instance | Sets the progress heartbeat and whether the 30 s timer needs a separate compile allowance. |
| Whether an opaque-origin sandboxed frame can be isolated | A test page under option B headers, in Safari, Chrome and Firefox | Decides whether threaded games can have drafts. |
| What a background tab does to workers | Switch apps for 30 s and 5 min during a worker sim | Decides whether away-pause must message workers before iOS freezes them. |

## 9. Implementation units (if unparked)

Each unit is **proposed**; none is filed.

1. **Recipe rules** (#1379): `-sDYNAMIC_EXECUTION=0`, `-sCROSS_ORIGIN` for any worker or pthread, no `blob:` scripts,
   `.br` sidecars for `.wasm` and data packs, the feature floor of 3.1, the `runtime` block generated from link flags.
   Done when a recipe test fails a build that breaks any rule.
2. **Feature check** (L1 helper and app): files under `packages/sdk/src/` beside `shim-mgba`, and the play route's
   launch path in `apps/web/src/routes/game/`. Done when a fixture declaring an unsupported feature shows the refusal
   without fetching its `.wasm`, and is not auto-retried.
3. **Compile heartbeat and memory errors** (L1): done when a fixture with a slow compile reaches `ready` past 30 s, and
   one with an impossible memory size reports `runtime-out-of-memory`.
4. **Draft-frame worker check** (conformance): one fixture that starts a worker and a pthread-free WASM module in `/d/`
   and `/g/`. Done when both reach first frame in Chromium and WebKit.
5. **Exit cleanup test**: section 6. Done when it passes in Chromium and WebKit.
6. **Isolation spike** (only when a threads-only game is unparked): option D on desktop Chrome first, then option B or
   E with a full COEP audit of the app. Done when a pthread fixture runs in a published frame on desktop Chrome and on
   an iPhone, or the blocker is written down.

## 10. Test scenarios

| Scenario | Input | Expected |
| --- | --- | --- |
| Floor build on iPhone | SIMD + bulk memory, single thread, iOS 16.4+ | Loads, first frame, pause, exit |
| Missing WASM feature | Build declares `memory64`, opened in Safari | Refused before download; specific message; no auto-retry |
| Threads without isolation | `threads: true` on today's headers | Refused with the threads reason, in the app, before the frame loads |
| Worker in a draft | Fork starts a worker from a same-origin URL in `/d/` | Fails the conformance check (proves the rule); passes with a `blob:` trampoline |
| Long compile | 60 MB `.wasm` on a slow device | Heartbeat keeps the ready timer alive; no `ready-timeout` |
| Memory too large | `initial` above the device budget | `runtime-out-of-memory` message, not a timeout |
| Exit | Worker sim running, player exits | No worker, frame or AudioContext left |
| CSP | Loader uses `new Function` or a `blob:` script | Build recipe refuses it before publish |

## 11. Risks

- **The iPhone memory ceiling may rule out the big engines entirely.** Detect early with the section 8 measurement in
  the first spike; fall back to desktop-only labels for those games.
- **App-wide COEP breaks something unrelated.** Fonts, review media and embeds load cross-origin. Detect with
  `Cross-Origin-Embedder-Policy-Report-Only` on the app before enforcing it (MDN COEP page, `report-to`); fall back to
  option E.
- **A game works published and fails in drafts.** This happens with any same-origin worker URL. Unit 4 catches it.
- **Feature data drifts.** Browser versions change. Re-pull the two datasets when a game is unparked, rather than
  trusting this page's tables.
- **Version floors age badly.** A floor fixed at iOS 16.4 is fine today but may become needlessly low. Revisit it with
  each recipe change, not per game.

## 12. Open questions

| Question | Recommended default | What changes if answered differently |
| --- | --- | --- |
| Engineering (record, do not ask): threads | Single-thread builds by default; threads as an opt-in tier; no isolation work until a threads-only game is unparked | If isolation lands first, Warzone, OpenRCT2 and the Luanti port open up without single-thread rebuilds (#1377 §5.2). |
| Engineering (record, do not ask): where to check features | Both: app pre-check from the manifest, frame re-check in the L1 helper | App-only misses isolation and worker facts; frame-only wastes the download. |
| Kevin: should a game the device cannot run still be listed? | List it, marked "runs on a computer" (or the needed iOS version); tapping it explains why | If hidden, players never learn the game exists on another device. |
| Kevin: refusal copy | Name the device or browser that works; never show a feature name or the word "error" | Copy only; no engineering change. |
| Pending evidence: iPhone memory and compile budgets | Measure in the first on-device spike (#1387 or #1388) | Sets the warning lines in 7.1 and may move heavy games to desktop-only. |

## 13. Ticket map

How the findings feed the parked series if Kevin unparks it. No ticket is changed by this page.

| Ticket | Finding that informs it |
| --- | --- |
| #1379 | Recipe rules (unit 1): `DYNAMIC_EXECUTION=0`, `CROSS_ORIGIN`, `.br` sidecars, feature floor, generated `runtime` block |
| #1380 | `runtime` declaration and the refusal state in the play view |
| #1384 | The L1 Emscripten helper owns the feature check, compile heartbeat and memory error |
| #1385 | This page; isolation spike only when a threads-only game is unparked |
| #1386 | OPFS and IndexedDB are absent in opaque frames; final save on exit |
| #1387 | Unciv (TeaVM) and BrowserCol (WASM-GC: iOS 18.2+) feature rows; record memory and compile time on iPhone |
| #1388 | Luanti needs threads (option B or E) and JSPI (iOS 27, Chrome 137, Firefox 153) or an Asyncify rebuild |
| #1389 | OpenRCT2's `blob:` script loader must be rewritten; it needs threads |

## Sources

OGM (core main `0a91461289d1a1d6b8a28623160467ec277bf743`):

- `packages/contracts/src/game-headers.ts`: CSP, COOP, CORP, no COEP
- `packages/host/src/frame.ts`: sandbox, `allow`, `dispose()`
- `packages/host/src/bridge.ts`: ready timer and `load.progress`
- `packages/host/src/sw/register.ts`: games-host service worker scope
- `packages/sdk/src/saves/report-frame-encoding.ts`: an existing `blob:` worker in the frame
- `packages/sdk/src/shim-mgba/stage.ts`, `docs/reference/shim-mgba.md`: staged runtime, no `blob:` scripts
- `services/games-host/src/server.ts`: sandbox CSP for `/p/ /d/ /l/`, CORS, compression
- `services/games-host/src/mime.ts`: `application/wasm`
- `services/games-host/src/audio-output.ts`: iPhone audio mirror limits
- `services/api/src/artifacts/media-proxy.ts`: CORP on proxied media
- `apps/web/public/_headers`, `apps/web/index.html`: app headers and cross-origin fonts
- `apps/web/src/routes/game/GameScreen.tsx`, `apps/web/src/features/editor/frame.ts`: retry and timeout
- `docs/research/2026-12-02-core-runtime-from-host.md`: capability declaration and bounded launch failure (#1849)
- `docs/research/2026-12-10-external-games-integration-families.md` (#1377, PR #2414)
- `research` branch: `docs/research/2026-11-26-armor-voice-external-games/context-dump.md` §8, §9

Public (read 2026-12-10):

- WebAssembly feature table:
  [`WebAssembly/website` `features.json`](https://raw.githubusercontent.com/WebAssembly/website/main/features.json),
  the data behind [webassembly.org/features](https://webassembly.org/features/)
- [MDN browser-compat-data 8.1.13](https://www.npmjs.com/package/@mdn/browser-compat-data) (`http.headers.*`,
  `api.*`, `javascript.builtins.*`, `html.elements.iframe.*`)
- MDN: [`Worker()` constructor](https://developer.mozilla.org/en-US/docs/Web/API/Worker/Worker),
  [`crossOriginIsolated`](https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated),
  [`Cross-Origin-Embedder-Policy`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Embedder-Policy),
  [`Permissions-Policy: cross-origin-isolated`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy/cross-origin-isolated),
  [`SharedArrayBuffer`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/SharedArrayBuffer)
  (read from the `mdn/content` sources)
- Emscripten `main`:
  [`site/source/docs/porting/pthreads.rst`](https://github.com/emscripten-core/emscripten/blob/main/site/source/docs/porting/pthreads.rst),
  [`site/source/docs/porting/asyncify.rst`](https://github.com/emscripten-core/emscripten/blob/main/site/source/docs/porting/asyncify.rst),
  [`src/settings.js`](https://github.com/emscripten-core/emscripten/blob/main/src/settings.js) (`CROSS_ORIGIN`,
  `DYNAMIC_EXECUTION`, `MAXIMUM_MEMORY`, `PTHREAD_POOL_SIZE_STRICT`, `OFFSCREENCANVAS_SUPPORT`),
  [`src/lib/libpthread.js`](https://github.com/emscripten-core/emscripten/blob/main/src/lib/libpthread.js) (worker
  spawn)
- [wasm-feature-detect](https://github.com/GoogleChromeLabs/wasm-feature-detect) 1.10.1 README (Apache-2.0)

Not reachable from this session, so not read directly: webassembly.org, web.dev, webkit.org, the WHATWG HTML spec and
WebKit's bug tracker. Their data or text came through the sources above. No public source for a WebKit per-page memory
limit was found.
