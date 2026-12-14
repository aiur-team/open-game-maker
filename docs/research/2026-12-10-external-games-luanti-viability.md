# External games IMP-11: Luanti family (Mineclonia, VoxeLibre) viability (#1388)

Research, 2026-12-10. OGM core main at `8ef0d493592c729606388611fd219c907d6547b7`. Docs only: no code, fork, build,
install, adapter, catalog entry or new ticket comes from this page.

**Status.** External-game work is still research-only (Kevin, 2026-11-26: "save the rest in tickets though, just park
them"). #1388 stays parked. Kevin listed it as P4 research on 2026-12-10, so this page writes up the viability study
part of the ticket. The 1–2 day hands-on spike and the 2–4 week adapter remain, which is why the PR says `Refs`, not
`Closes`. A like is not approval to import.

**What this page answers.** IMP-11 in the 11-26 context dump
(`docs/research/2026-11-26-armor-voice-external-games/context-dump.md`, `research` branch, §3.1, §3.6, §9): can one
Luanti runtime in OGM play Mineclonia and VoxeLibre? What gates it? What exactly should the spike prove? What do the
licences require of OGM?

**What it does not repeat.**

- How to play each game unchanged, reviews and the play order: #1376 (PR #2413,
  `docs/research/2026-12-10-external-games-play-originals.md`, cards 1 and 6).
- The family-by-family seam comparison and the shared host gaps (storage redirect, isolation, audio mirror, cursor
  input, multi-file saves): #1377 (PR #2414, `docs/research/2026-12-10-external-games-integration-families.md`, §3.6 and
  §5). This page cites those sections and only adds what is specific to Luanti.
- Standalone source roots: done in #1378 (PR #1859). A Luanti fork would register as a standalone game.

**Method.** Shallow clones, read on 2026-12-10, of the upstream engine, the WASM port, the port's engine fork, the
port's shim library and the VoxeLibre mirror (commits in [Sources](#sources)). Nothing was built or run. Codeberg,
git.minetest.land (Mesehub), content.luanti.org and blog.luanti.org could not be reached from this session. Facts
from those hosts come from search-engine snippets and are labelled **reported**. Labels: **fact** (read in code or a
licence file at a pinned commit), **reported** (secondary or search snippet), **proposed** (a recommendation, not
decided), **open** (Kevin or a build test decides).

## 1. Answer in one screen

1. **Viable on desktop Chromium, not yet on iPhone.** The only browser route is `paradust7/minetest-wasm` (MIT), which
   builds a Luanti 5.18.0 fork. It needs threads, cross-origin isolation, JSPI, WebGL2 and a fixed ~1.875 GiB heap
   (fact). Chrome and Edge ship JSPI. Firefox shipping is reported. Safari, and so every iPhone browser, does not ship
   it (reported, caniuse). If Kevin plays on an iPhone (#1376's default assumption), Luanti in OGM is desktop-only.
2. **The port is alive.** It had 68 commits in July–December 2026, the latest on 2026-12-03. It tracks upstream
   releases (merged 5.17.0 on 2026-08-30 and 5.18.0 on 2026-11-03), and it gained world zip export and import on
   2026-12-01 (fact). #1376 says "no working browser build was found". That is out of date: a maintained port exists.
   Whether its hosted copy plays Mineclonia well is **pending evidence** (spike step 2).
3. **OGM cannot start it today.** The blockers are host gaps, not Luanti problems. The frame's `allow` list has no
   `cross-origin-isolated` and the games host sends no COEP (#1377 §5.2, #1385). Sandboxed preview frames have an opaque
   origin, so the port's OPFS storage modes fail and only `?storage=memory` can work (#1377 §5.1). The port's own page
   uses inline scripts and inline `onclick` handlers that OGM's CSP refuses, so OGM needs its own boot page (fact,
   §3.4).
4. **One engine helper, two game packs.** The port already loads a game as a separate "pack" (a zstd tar) and boots
   straight into a world with `--go --gameid <id> --world <name>` (fact). That maps directly onto #1377's L1 engine
   helper with an L2 pack config for each game. Each game still needs its own play and save tests. VoxeLibre alone is
   about 6,700 files and 78 MiB gzip-compressed at the mirror head (measured).
5. **Licences allow hosting, with duties.** Engine LGPL-2.1-or-later; engine media CC BY-SA 3.0/4.0 plus Apache-2.0
   and CC BY 4.0 items; port and shims MIT; VoxeLibre GPL-3.0-or-later with media under CC BY-SA 3.0/4.0, CC BY 3.0/4.0
   and CC0, and its `LEGAL.md` says no non-free licences. Mineclonia is GPL-3.0-or-later code with CC BY-SA 4.0 media
   (reported). OGM must publish the exact engine source it serves, show attribution and licence notices, and keep
   ShareAlike on any changed media. Before any public build, drop the port's EOL OpenSSL 1.1.1n (§4.3).
6. **Recommendation (proposed).** Keep #1388 parked. When Kevin unparks it, run the 1–2 day spike **outside OGM
   first**: a plain static origin with COOP and COEP, desktop Chrome, Mineclonia only. Its pass/fail table is §6.
   Start the OGM adapter (§7) only after the spike passes **and** #1385 has a decision on isolating the play route.
   Phone and shared worlds stay gated (#1391).

## 2. What exists upstream (facts at the pinned commits)

| Piece | What it is | State on 2026-12-10 |
| --- | --- | --- |
| Luanti engine ([luanti-org/luanti](https://github.com/luanti-org/luanti)) | C++ engine, Lua game API, IrrlichtMt renderer | `5.19.0-dev`. IrrlichtMt has `EMSCRIPTEN` branches (SDL device, EGL manager, GLES2), but there is no Emscripten target in the main CMake. There is no official web build. |
| WASM port ([paradust7/minetest-wasm](https://github.com/paradust7/minetest-wasm), MIT) | Build scripts, emsdk patches, launcher page, workers | Active: 68 commits Jul–Dec 2026. The README calls it "an experimental port". Tested on Ubuntu 20.04 only. |
| Port's engine fork ([paradust7/luanti](https://github.com/paradust7/luanti), branch with commit `27e23e44`) | Upstream 5.18.0 plus web patches: `src/mainloop.cpp` (exported `emloop_*` calls) and `src/volume_backend.cpp` (SQLite-in-OPFS filesystem) | 34 commits by the port author on top of upstream. Last merged from upstream at 5.18.0 on 2026-11-03. The volume backend is "temporarily here, will be moved". |
| Shim library ([paradust7/webshims](https://github.com/paradust7/webshims), MIT) | Socket emulation over WebSocket and WebTransport through a proxy | Only needed for networking and ContentDB. Solo play does not need it. |
| VoxeLibre ([VoxeLibre/VoxeLibre](https://github.com/VoxeLibre/VoxeLibre) mirror) | Lua game, `version=0.93.0-SNAPSHOT`, `disallowed_mapgens = v6` | The mirror head is 2026-09-15. The canonical repo is on Mesehub (not reachable here), so the mirror may lag. Latest tag on the mirror: `0.92.3`. |
| Mineclonia (Codeberg, not reachable) | Lua game, fork of the MineClone2 line | Reported: 0.123.x is the latest; ContentDB says Luanti 5.9+ is needed. |

Build facts from `common.sh` and `build_luanti.sh` at `9d33f631`:

- Compiler flags: `-pthread -fwasm-exceptions -sJSPI`.
- Engine link: `-sPROXY_TO_PTHREAD=1 -sOFFSCREENCANVAS_SUPPORT=1`, `-sUSE_SDL=2`, `-sWASMFS=1`, `-sUSE_WEBGL2 -sMIN_WEBGL_VERSION=2`,
  `-sPTHREAD_POOL_SIZE=22`, `INITIAL_MEMORY=2013265920`, and no `ALLOW_MEMORY_GROWTH`, so the heap is fixed.
- Statically linked: zlib, libjpeg, libpng, freetype, ogg, vorbis and sqlite3 (emsdk ports), plus zstd, curl 7.82.0,
  OpenSSL 1.1.1n, libarchive 3.6.1, libzip 1.11.4 and the shims.
- The emsdk is patched (`emsdk_jspi.patch`, `emsdk_libegl.patch`, `emsdk_wasmfs_opfs_subdir.patch` and others). A
  stock emsdk does not reproduce the build.
- JSPI arrived on 2026-07-30 (commit `18ef9f7`, "Switch to JSPI + offscreen canvas + main in worker"). Before that the
  port used pthreads with `-fexceptions` and no JSPI. So a JSPI-free build has existed, on an older engine (§8).

## 3. Browser and OGM gates

| Gate | Requirement (fact) | Status | Effect on OGM |
| --- | --- | --- | --- |
| Threads | `-pthread`, a pool of 22 workers, `SharedArrayBuffer` | Needs COOP + COEP on the document and `cross-origin-isolated` in the frame `allow`. The port's `htaccess_release` sets both headers. | **Blocker.** OGM sends COOP but no COEP (`packages/contracts/src/game-headers.ts`). The frame `allow` is `autoplay *; fullscreen 'none'; gamepad *` (`packages/host/src/frame.ts`). Owner: #1385, #1377 §5.2. |
| JSPI | `-sJSPI` | Chrome/Edge 137+ (May 2025). Firefox: Mozilla intent to ship for Fx153 (reported). Safari 26.x: not supported (reported, caniuse). | **iPhone blocker.** Every iOS browser runs WebKit. |
| Memory | Fixed ~1.875 GiB heap, plus worker stacks | Desktop is fine in principle. Android Chrome may refuse the allocation; untested. | Measure peak memory and start time in the spike; consider a smaller `INITIAL_MEMORY` with growth (§8). |
| Graphics | WebGL2 through EGL/GLES2 stubs, `OffscreenCanvas` drawn from a worker | Widely supported on desktop. | None expected. Measure frame rate on the reference laptop. |
| Storage | WasmFS with `volume` (SQLite in one OPFS file, the default), `opfs`, or `memory` | OPFS throws in opaque-origin frames. The launcher stops when the persistent storage it was asked for is unavailable (README). | Use `?storage=memory` in `/d/ /p/ /l/` frames and keep the world as an OGM save (§5). Published `/g/` frames share one origin across games, so OPFS there would need per-game naming. Prefer memory everywhere (proposed). |
| CSP | OGM: `script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self' blob:`, `connect-src 'self' blob: data:` | The port's `index.html` has inline `<script>` blocks. `launcher.js` injects 25 inline `onclick=` handlers. The pthread worker URL is a same-origin file (`worker.js`), which is fine. | OGM ships its own boot page and drives the exported `emloop_*` calls. Do not reuse the port's menu UI. `connect-src 'self'` also blocks the default proxy. That is desired for solo play. |
| Pointer lock | `emloop_set_pointerlock` → `emscripten_request_pointerlock("#canvas")` | OGM frames already allow `allow-pointer-lock` in both sandbox variants (`frame.ts`). | Mouse look works once the frame has focus. Escape belongs to the OGM pause (#1377 §5.6). |
| Network | ContentDB, multiplayer and "Open to Internet" go through a WebSocket/WebTransport proxy (default: the port author's test server) | Solo play needs none of it. | Build without networking, or block it by CSP. Shared worlds are #1391. |

## 4. Licences

### 4.1 Per component (fact unless marked)

| Component | Code | Media / data | Source |
| --- | --- | --- | --- |
| Luanti engine | LGPL-2.1-or-later. IrrlichtMt: zlib-style Irrlicht licence. JThread: MIT. Bundled Lua: MIT. | CC BY-SA 3.0 by default. Textures by Zughy, cx384 and DS: CC BY-SA 4.0. `refresh.png` and three ContentDB icons: Apache-2.0. `server_public.png`: CC BY 4.0 (Twemoji). Fonts: Arimo, Cousine and Droid Sans Fallback under Apache-2.0, plus Bitstream Vera. | `LICENSE.txt` at `b9f2853b` |
| WASM port and shims | MIT (both repos) | Launcher favicon and preview image: no separate notice found. Do not reuse them (proposed). | `LICENSE` in each repo |
| Libraries linked into the `.wasm` | zlib, IJG (libjpeg), libpng, FreeType (FTL or GPL-2.0), BSD (ogg, vorbis, zstd, libarchive, libzip), public domain (sqlite), curl licence, OpenSSL/SSLeay dual licence (1.1.1n) | n/a | `fetch_sources.sh`, `build_luanti.sh`; licence names are standard upstream facts and need checking per pinned version in #1379 |
| VoxeLibre | GPL-3.0-or-later. Some mods carry another licence (MIT, LGPL-2.1, zlib); `LEGAL.md` treats that as dual licensing. | Default CC BY-SA 3.0. Pixel Perfection-based textures (by XSSheep): CC BY-SA 4.0. Armor trim models: CC BY 4.0. Main menu images: CC0. Music by Dark Reaven Music: CC BY-SA 3.0. Per-mod notices mix CC BY 3.0/4.0, CC BY-SA 3.0/4.0 and CC0. "No non-free licenses are used anywhere." A scan of mod READMEs and licence files found no NC or ND licence. | `LEGAL.md`, `CREDITS.md`, `mods/**/README*`, `mods/**/LICENSE*` at `4492ce6f` |
| Mineclonia | GPL-3.0-or-later (reported; one fork on ContentDB says GPL-3.0-only, so read the official `LICENSE`) | CC BY-SA 4.0 (reported) | Libre Game Wiki and Mineclonia wiki snippets; the 11-26 appendix. Per-file media notices are **pending** (Codeberg not reachable). |

### 4.2 What OGM must do if it ever serves a build (proposed; a #1379 recipe input, not legal advice)

1. **Engine source.** The `.wasm` contains the LGPL engine statically linked with everything else. Serve the exact
   corresponding source of the fork, OGM patches included, with the build recipe that reproduces that `.wasm`. Every
   change OGM makes to engine C++ (for example a pause export) is LGPL and is published.
2. **Game source.** The Lua game is shipped as source inside the pack, so GPL source is present. Keep `LICENSE.txt`,
   `LEGAL.md` and the mod READMEs in the pack, and link to the upstream commit.
3. **Media attribution.** CC BY and CC BY-SA need credit, the licence and a note of changes. Keep the game's
   `CREDITS.md` and `LEGAL.md` reachable from the OGM game page, and do the same for the engine's media list. Any
   texture or sound OGM changes stays CC BY-SA, so OGM's own art never gets mixed into it.
4. **No OGM branding inside game media.** Keep the separation: the OGM host chrome is ours; the frame content is
   theirs.
5. **No game data in OGM storage beyond the world save.** Packs are build artifacts staged from pinned sources by the
   #1379 recipe. Nothing is committed to OGM repos and no download links are committed.

### 4.3 Licence and security flags

- **OpenSSL 1.1.1n.** It has been end-of-life since September 2023. Its licence (OpenSSL/SSLeay) predates Apache-2.0,
  and its compatibility with the GPL family is disputed. Solo play does not need it: Luanti has `ENABLE_CURL` and
  `ENABLE_OPENSSL` CMake options (`src/CMakeLists.txt` 71, 254). The port, however, links `-lssl -lcrypto -lemsocket`
  unconditionally. **Proposed:** the OGM recipe builds without curl, OpenSSL and the socket shims. Whether the port
  links cleanly without them is **pending evidence** (spike step 5).
- **Minecraft likeness.** Both games are "inspired by Minecraft" (VoxeLibre `LEGAL.md`). Their media is original or
  CC-licensed, not Mojang's. Even so, Luanti's Android app was pulled from Google Play on a Tracer.AI DMCA notice filed
  for Microsoft in August 2026. The notice was rescinded and the app reinstated on 2026-09-08 (reported; Luanti blog
  posts 2026-08-27 and 2026-09-08). Risk for OGM: an automated notice against a hosted page. Mitigation (proposed):
  never use "Minecraft" in OGM titles, descriptions or tags for these games, and keep the upstream names and credits.

## 5. Saves

- **World format (fact, `doc/world_format.md`).** A world is a directory: `world.mt`, `env_meta.txt`, `map_meta.txt`,
  `map.sqlite`, authentication data (`auth.sqlite` or `auth.txt`) and player data, plus whatever backends `world.mt`
  selects. `map.sqlite` grows with exploration. That is why #1377
  §3.6 and §5.5 call it an opaque multi-file save that needs binary, chunked, async saves. This page agrees and adds no
  new contract.
- **Hooks the fork already has (fact).**
  - `emloop_zip_world(id, name)` writes a world as a zip.
  - `emloop_upload_world_check`, `emloop_upload_world_install` and `emloop_upload_world_discard` restore a world from a
    zip.
  - `emloop_list_worlds` and `emloop_disk_usage` exist too.
  - All are exported through `Module.cwrap` in `launcher.js` (lines 1145–1164). These are the natural L1 save calls: snapshot = zip the world; restore = install the zip
  before `emloop_invoke_main`.
- **Consistency (open).** In singleplayer the server thread writes the map database while the game runs. Whether
  `emloop_zip_world` gives a consistent copy mid-game is unverified. Proposed: take the snapshot while the game is
  paused (§7, pause), or after the engine's own save on exit, and test both in the spike.
- **Size.** OGM caps a save at 512 KiB (`services/api/src/saves/routes.ts`), and bridge messages at 262,144 bytes. A
  Luanti world passes that after a few minutes of travel (to be measured in the spike). Until #1386 lands, the honest
  behaviour is local-only worlds plus explicit export. It must not be a silently truncated cloud save.

## 6. Spike plan (1–2 engineer days, only after Kevin unparks #1388)

Scope: desktop Chrome on the reference laptop, Mineclonia only, outside OGM (a plain static origin with COOP and COEP).
VoxeLibre is a second-pack check on day 2 if day 1 passes. No OGM code changes.

1. **Build.** Build the port at a pinned commit with its own `build_all.sh`, inside its Dockerfile. Done when
   `luanti.wasm` and the base pack are produced, and the build time, `.wasm` size and pack sizes are recorded.
2. **Boot.** Stage the Mineclonia pack (pinned release, from source; no committed link). Open
   `?storage=memory&gameid=mineclonia&go&world=spike`. Done when the world renders; record time to first frame and
   peak memory (Chrome task manager).
3. **Play loop.** Walk, dig, place, craft a pickaxe, open the inventory, spend one day/night cycle, travel 500 nodes.
   Done when it plays without crashes; record median and 1% low frame rate.
4. **Save and restore.** Zip the world with `emloop_zip_world`, reload the page, restore with the upload calls, and
   confirm inventory and terrain. Do it twice: once after pausing, once mid-movement. Record the zip size after 5 and
   after 30 minutes.
5. **Trim.** Rebuild with `ENABLE_CURL=OFF` and without OpenSSL and the socket shims. Done when it links and step 2
   still passes, or the failure is recorded.
6. **Second pack.** Repeat steps 2–4 with VoxeLibre. Record any engine-version or mapgen differences (VoxeLibre refuses
   `v6`).
7. **Gate probes (no fix).** Same build in Firefox (JSPI on?) and Safari (expected to fail), and inside a sandboxed
   opaque-origin iframe with and without `cross-origin-isolated`. Record the exact errors.

| Scenario | Input | Expected for "pass" |
| --- | --- | --- |
| Cold boot | Desktop Chrome, empty cache, memory storage | First frame in under 30 s; no fatal error in the log |
| Memory | 10 minutes of play | Peak tab memory recorded; no out-of-memory error |
| Craft | Wood → planks → sticks → wooden pickaxe | Item in inventory |
| Restore | Zip, reload, restore | Same position ±1 node, same inventory, edited terrain intact |
| Second pack | VoxeLibre, same engine build | Steps 2–4 pass, or a named incompatibility is recorded |
| No network | Build without curl/OpenSSL | Solo boot unaffected |
| Safari | Same page | Fails at JSPI; the error is recorded (documents the iPhone gate) |

**Stop rule.** If step 2 or 3 fails on desktop Chrome, stop and report. The family stays a #1376 "play the original"
recommendation only.

## 7. Adapter outline, if the spike passes (proposed; 2–4 weeks per the 11-26 estimate)

This follows #1377 §6 (L1 helper, L2 config) and adds only the Luanti specifics.

- **Consumes:**
  - #1378: standalone source root.
  - #1379: fork and import recipe (pin, build recipe, licence bundle).
  - #1385: a play route with isolation and JSPI feature checks.
  - #1386: binary async saves.
  - #1380: adapter scaffold and the conformance tests.
- **Provides:** an L1 `luanti` helper. Each game gets an L2 pack config (game id, pinned release, allowed mapgens, save
  schema version).

| Seam | Luanti specifics |
| --- | --- |
| Boot | OGM's own boot page loads `luanti.js`, installs the base and game packs (`emloop_install_pack`), applies settings (`emloop_set_conf`), installs the saved world if there is one, then calls `emloop_invoke_main` with `--go --gameid <id> --world <name>`. Before running, check for `crossOriginIsolated` and `'Suspending' in WebAssembly`, and show the host's bounded launch failure if either is missing. |
| Pause | The engine already pauses singleplayer when a pausing menu is open: `updatePauseState()` stops the server step and calls `sound_manager->pauseAll()` (`src/client/game.cpp` 2095–2107). Its `pause_on_lost_focus` setting opens the pause menu on focus loss (line 592), but that shows Luanti's own menu. Proposed: a small exported `emloop_set_paused(bool)` fork patch that sets the same state without the formspec (LGPL; published per §4.2). |
| Input | Desktop: keyboard and mouse pass through, with pointer lock. Escape must reach the OGM pause first (#1377 §5.6). Controller and phone input are out of scope until the iPhone gate moves. Luanti's own touch controls exist for later. |
| Audio | OpenAL through Emscripten's `libopenal.js`. Whether the iPhone mirror can rebuild it is moot while Safari lacks JSPI. Desktop master volume is mapped to Luanti's `sound_volume` setting. |
| Saves | Snapshot = `emloop_zip_world` while paused; restore = upload-check + install before main. The OGM save is an opaque zip with `saveSchemaVersion` = engine version + game release. |
| Updates | Refuse to load a world written by a newer game release (VoxeLibre's world-upgrade limits; context dump §3.6). Pin engine and game together. |

**Done when (from the 11-26 IMP-11 row):** one survival pack plays and saves in OGM on desktop Chrome. Memory and
features are reported in the game manifest. The second pack reuses the helper and passes its own play and save tests.
Phone and multiplayer stay gated.

## 8. Risks

| Risk | Early signal | Fallback |
| --- | --- | --- |
| Single maintainer: the port and fork are one person's work, and the README says "experimental" | No commits for months; upstream merges stop | OGM keeps its own fork pinned (#1379). Pushing the volume backend and the `emloop_*` exports upstream is the maintainer's stated plan ("will be moved"); watch it. |
| Isolation never lands in OGM (#1385 declined) | Kevin or core decides against COEP on the app | Luanti stays a "play the original" item. No single-thread Luanti build is known. |
| JSPI absent on target devices | Kevin plays on iPhone | Desktop-only label. Or try the pre-JSPI build (before `18ef9f7`, older engine) as a Safari experiment: pending evidence, and it means maintaining an older fork. |
| 1.875 GiB fixed heap fails on mid-range machines | Out-of-memory at boot in the spike | Try a smaller `INITIAL_MEMORY` with `ALLOW_MEMORY_GROWTH` (slower with pthreads), and lower the view range. |
| World saves outgrow OGM limits | Zip > 512 KiB within minutes | Local-only worlds with explicit export until #1386. |
| Automated takedown notice (Minecraft likeness) | A notice against a hosted page | Naming rule in §4.3. Credits kept. Remove the page pending counter-notice. |
| Mineclonia licence details unverified here | Official `LICENSE` differs from the reported "or later" | Read the Codeberg `LICENSE` and per-file notices in the #1379 recipe before any build is served. |

## 9. Corrections to earlier docs

- #1376 (PR #2413), Mineclonia card: "No working browser build was found". In fact a maintained experimental port
  exists (§2). It is still not an official Luanti build, and nobody has verified that it plays Mineclonia.
- #1376, Phone line: "Since a DMCA notice in Aug 2026 the app is **not on Google Play**". Luanti's blog reports the
  notice was rescinded and the app reinstated on 2026-09-08 (reported; blog.luanti.org not reachable here). The
  Android route via Google Play is open again.
- 11-26 context dump §3.1: "the inspected browser derivative is development-version code". The fork now tracks
  upstream releases (5.17.0 and 5.18.0 merges). The heap and JSPI facts still hold.

## 10. Open questions

| Question | Recommended default | What changes if answered differently |
| --- | --- | --- |
| Kevin: which phone? (shared with #1376) | iPhone, so Luanti in OGM is desktop-only | Android: JSPI works in Chrome. The spike adds an Android Chrome memory check. |
| Kevin: Mineclonia or VoxeLibre first? | Mineclonia (smaller pack, broad Luanti version support, reported) | VoxeLibre first: same spike, swap steps 2 and 6 |
| Engineering (record, do not ask): isolate the OGM play route for threaded games? | Decide in #1385, not here; Luanti alone does not justify it | If isolation lands for Warzone or OpenRCT2, Luanti gets it for free |
| Engineering: networking in the OGM build? | None. Build without curl, OpenSSL and the socket shims; CSP blocks the proxy anyway | Shared worlds become a #1391 server exception with an OGM-run proxy |

## Sources

OGM (core main `8ef0d493592c729606388611fd219c907d6547b7`):

- `packages/contracts/src/game-headers.ts`: CSP, COOP, no COEP
- `packages/host/src/frame.ts`: sandbox (`allow-pointer-lock`) and the `allow` list
- `services/api/src/saves/routes.ts`: `MAX_SAVE_BYTES`
- `research` branch: `docs/research/2026-11-26-armor-voice-external-games/context-dump.md` (§3.1, §3.6, §9 IMP-11)
- PR #2413 (#1376) and PR #2414 (#1377), open; PR #1859 (#1378), merged

Upstream (public; shallow clones read on 2026-12-10):

| Project | Repository | Commit |
| --- | --- | --- |
| Luanti | [luanti-org/luanti](https://github.com/luanti-org/luanti) (`LICENSE.txt`, `src/client/game.cpp`, `src/CMakeLists.txt`, `irr/src/CMakeLists.txt`) | `b9f2853b39cef24b8c10b419a831c2819728486d` |
| Luanti WASM port | [paradust7/minetest-wasm](https://github.com/paradust7/minetest-wasm) (`README.md`, `common.sh`, `build_luanti.sh`, `fetch_sources.sh`, `static/`) | `9d33f63176aa4d46c069274610b148a13b03c00f` |
| Port's engine fork | [paradust7/luanti](https://github.com/paradust7/luanti) (`src/mainloop.cpp`, `src/volume_backend.cpp`) | `27e23e447ba6e0d0c67bd9e63aac19c703d1f3c0` |
| Port's shims | [paradust7/webshims](https://github.com/paradust7/webshims) | default branch head, 2026-12-10 |
| VoxeLibre (mirror) | [VoxeLibre/VoxeLibre](https://github.com/VoxeLibre/VoxeLibre) (`LEGAL.md`, `CREDITS.md`, `game.conf`, `mods/`) | `4492ce6ff8d856daa4567abe2ea689f4e7a39842` |

Web (read through search results; hosts not reachable from this session are marked):

- JSPI support: [web-features explorer](https://web-platform-dx.github.io/web-features-explorer/features/wasm-jspi),
  [caniuse](https://caniuse.com/wf-wasm-jspi), [Mozilla intent to ship](https://groups.google.com/a/mozilla.org/g/dev-platform/c/8cOxM-dWaNs),
  [Chromium intent to ship](https://groups.google.com/a/chromium.org/g/blink-dev/c/w_jCD4gf7Bc)
- Luanti DMCA: [2026-08-27 post](https://blog.luanti.org/2026/08/27/luanti-dmca-tracer-ai/) and
  [2026-09-08 post](https://blog.luanti.org/2026/09/08/dmca-rescinded/) (host not reachable; content from search
  snippets)
- Mineclonia licence and version: [Libre Game Wiki](https://libregamewiki.org/Mineclonia),
  [Mineclonia wiki](https://mineclonia.codeberg.page/wiki/meta/mineclonia.html) (search snippets; Codeberg not
  reachable)
