# Local test and emulation harness for handheld export (Miyoo Mini Flip first, Steam Deck later)

Date: 2026-12-11. Research agent, handheld-export spike. Status: research, nothing committed.

**Question.** How can a cloud agent (Linux x86 container, no device, no GPU, Chromium + Playwright installed) prove that
a handheld export ticket works without Kevin's Miyoo Mini Flip?

**Short answer.** It can do almost all of it, and most of it was run here today. One JS bundle and one ~70-line C spike
runtime (QuickJS-ng plus a software framebuffer) gave **byte-identical frames and identical game state** across:

- Chromium at 640x480
- native x86
- x86 with SDL2 on the dummy driver
- armhf (Ubuntu cross gcc, static) under qemu-user
- armhf built with the **real Miyoo toolchain** (GCC 8.3, glibc 2.28 sysroot) under qemu
- an armv7 Docker container capped at 128 MB, launched from a fake SD card through `launch.sh`
- a libretro core under headless RetroArch 1.18

Only absolute frame time on the device can't be measured without hardware. The harness swaps it for deterministic
work counters (QuickJS interrupt ticks, callgrind instruction counts). One calibration run on the real device later
turns those counters into milliseconds.

## Corrections the plan needs first

1. **The Mini Flip is not only 640x480.** Reviews list a 2.8-inch 750x560 IPS panel, an SSD202D and 128 MB DDR3
   (search summary of retrohandhelds.gg, androidauthority, steamdeckhq). The firmware code is clearer:
   - MinUI's `miyoomini` platform uses a **752x560** framebuffer (`FIXED_WIDTH (is_560p?752:640)`). It turns that on
     only when the panel offers mode `752x560p` and the user flag `enable-560p` is set. Otherwise it runs 640x480.
   - MinUI names model `MY285` "Miyoo Mini Flip" (`workspace/miyoomini/platform/platform.c:209,569`).
   - spruceOS hard-codes the Mini Flip at **752x560**
     (`App/PyUI/main-ui/devices/miyoo/mini/miyoo_mini_flip_specific_model_variables.py`).

   So every golden must exist at **640x480 and 752x560**, with letterboxing decided per firmware.
2. **The Miyoo toolchain sysroot ships SDL 1.2, not SDL2.** `libSDL-1.2.so.0.11.4`, SDL_image-1.2 and SDL_mixer-1.2
   are in `miyoomini-toolchain/usr/arm-linux-gnueabihf/sysroot/usr/lib`. SDL2 for this SoC exists only as libraries
   that firmwares vendor themselves; for example spruceOS ships `Emu/NDS/libs_MiyooMini/libSDL2-2.0.so.0`. The runtime
   should therefore:
   - draw into **its own framebuffer** (as the spike does);
   - treat SDL2, SDL1.2, fbdev and libretro as thin presenters around it;
   - ship any SDL2 it needs in its own `lib/` folder.
3. **OnionOS and the Mini Flip.** A shallow clone of `OnionUI/Onion` (HEAD 2026-01-21) has no `MY285` reference.
   spruceOS (HEAD 2026-12-10) lists "Miyoo Mini Flip" in its `miyoomini` family, and MinUI lists it too (marked
   "Legacy", release MinUI-20251023-0). Treat spruce and MinUI as the primary Flip targets. Onion still uses the same
   `App/<name>/config.json` format. A Notebookcheck headline claims Onion support for the Flip; I could not fetch it
   (host blocked), so it is unverified.

## Environment facts (this container, 2026-12-11)

| Item | Result |
|---|---|
| CPU | Intel Xeon @ 2.10GHz, 4 cores, 16 GB RAM, no GPU |
| `which docker qemu-arm-static qemu-arm` | docker CLI only; no qemu at the start |
| apt | Works after `apt-get update` (archive.ubuntu.com reachable). Candidates: qemu-user-static 8.2.2, qemu-user 8.2.2, gcc-arm-linux-gnueabihf 13.3, libsdl2-dev 2.30.0, retroarch 1.18.0, retroarch-dev, libretro-* cores |
| Docker | CLI is present but no daemon is running. **`dockerd` starts as root** (cgroup v1, overlayfs). Docker Hub pulls work |
| binfmt_misc | Not mounted. `mount -t binfmt_misc binfmt_misc /proc/sys/fs/binfmt_misc` works, and registering qemu-arm with flag `F` lets `docker run --platform linux/arm/v7` run |
| GitHub | `git clone https://github.com/...` of public repos works. `gh api` to non-session repos is refused. Release downloads work: the 279 MB Miyoo toolchain tarball downloaded |
| WebFetch | Most non-GitHub hosts are blocked (notebookcheck, retrododo, cnx-software, chromedevtools.github.io). WebSearch works; its summaries are cited as such |
| Playwright | Global `playwright@1.63.0` at `/opt/node22/lib/node_modules/playwright`, browsers in `/opt/pw-browsers` (chromium-1243) |
| npm | Works. `quickjs-emscripten@0.32.0`, `pngjs@7`, `pixelmatch@5` installed into scratch |
| valgrind | 3.22 is preinstalled |
| qemu TCG plugins | Not available: Ubuntu's qemu-user and qemu-user-static are built without `-plugin`, so there is no `libinsn.so` instruction counting |
| `ulimit -v` with qemu-user | Breaks it. qemu reserves a 4 GB guest space and a 128 MB JIT buffer ("Unable to find a guest_base"). Use a Docker `-m` cgroup or the QuickJS heap cap instead |

## Layered harness design

```
               same game bundle (Vite build -> single IIFE/ES2020 JS + assets)
                                      |
  L1 browser twin  ---- L2 native host runtime ---- L3 ARM under qemu ---- L4 libretro core
  (Chromium, 640x480     (x86 build of ogmrt,         (Miyoo toolchain build,   (same runtime as
   and 752x560, fake      headless framebuffer        qemu-user/Docker armv7,   .so, RetroArch
   pad, replay stepping,  dump, optional SDL2         128 MB cgroup, work       null drivers or a
   goldens)               dummy presenter)            units, OOM checks)        mini frontend)
                                      |
  L5 SD-card image: assemble firmware layouts into temp roots, validate, run launch.sh inside armv7 container
  L6 sync: fake OGM API (update check, score sync, fault injection) reached from L1-L3
```

The **contract** that holds the layers together:

- A **deterministic tick API.** The game exposes `tick(t)`. The host owns time and input, so no layer depends on
  `requestAnimationFrame` or wall time.
- **Replays in OGM's own format.** Use `ReplayRecord` from `packages/host/src/replay.ts`: ActionFrames per tick, plus
  keyframes with `replayFingerprint`. Layers 2 to 4 consume a compact derived form (tick, button mask). Agents can
  record a replay once in the browser and play it back everywhere.
- **Two oracles.**
  1. State fingerprint parity, using the same `canonical()` + fingerprint as `replay-runner.ts`.
  2. A framebuffer golden: exact for the native layers, pixelmatch with tolerance against Chromium.

### L1: browser-level device simulation (correctness, layout and input; not perf)

- **Viewport.** Run Playwright with `viewport {640,480}` and `{752,560}`, `deviceScaleFactor: 1`, the SwiftShader
  args the repo already uses (`SOFTWARE_ARGS` in `packages/gm-verify/src/browser.ts`), and
  `image-rendering: pixelated`.
- **Device profile.** Add `miyoo-mini-flip` (both sizes) next to the `iphone13` alias in `gm-verify/src/perf.ts`
  `DEVICE_ALIASES`. Set no touch, `hasTouch:false`, and gamepad-only input.
- **Fake pad.** Use `addInitScript` to define `Navigator.prototype.getGamepads`, returning one standard-mapping pad.
  D-pad buttons 12 to 15, A/B/X/Y on 0 to 3, L/R on 4 and 5, Select 8, Start 9, Menu 16. Drive it from
  `window.__pad`. `gm-verify/src/qa/player.ts:254-280` already does this for QA journeys; reuse it and add a "Miyoo"
  id and button set.
- **Replay stepping.** Don't sleep. Call `window.__step(n)` between input changes, as the spike does and as
  `replayInputsThrough()` does with `renderAt`.
- **Goldens.** Screenshot the canvas locator, then compare with `pixelmatch` (threshold 0.1, max differing pixels 0
  for 2D fill paths). The repo has no Playwright `toHaveScreenshot` use today; the grep only hit unrelated vitest
  snapshots. Store goldens beside the export fixture.
- **CPU throttling.** `Emulation.setCPUThrottlingRate` is already used in `gm-verify/src/perf.ts:55` (default 4).
  **Measured here, it does not model the device.** On the same JS:

  | Engine | Time |
  |---|---|
  | V8 JIT | 66 ms |
  | V8 `--jitless` | 243 ms |
  | QuickJS-ng native x86 | 676 ms |
  | QuickJS-ng armhf under qemu | 5,722 ms |

  QuickJS is about **10x slower than V8 JIT** and 2.8x slower than V8's interpreter before any CPU difference.
  A Cortex-A7 at 1.2 GHz is a further order of magnitude slower per core than this Xeon. I found no direct
  SSD202D/A7 Geekbench number (WebSearch found none; Retroabxy's Miyoo Mini page has empty benchmark fields), so that
  factor is an estimate. Use L1 throttling (rate about 20, plus `--js-flags=--jitless`) only as a coarse "obviously
  too slow" smoke test. Perf gates belong in L2 and L3.

**Run here:** `web/pw.mjs` (appendix A). Results:

- 300 ticks, 5 input changes: state `{"x":300,"y":220,"score":15,"seed":11650907}`.
- **0 differing pixels** against the native x86 PPM.
- `cpuRate 1` ran in 94 ms; `cpuRate 6` in 540 ms, with identical output.

### L2: native runtime on the x86 host

- Build `ogmrt` (QuickJS-ng + `gm.*` canvas-like API writing into a `uint32_t fb[W*H]`) for x86 with plain gcc.
  The **core needs no SDL**: it dumps the framebuffer to PPM/PNG at requested ticks.
- An optional `-DWITH_SDL` presenter blits to an SDL2 window. `SDL_VIDEODRIVER=dummy` works (75 ms for 300 ticks).
  `SDL_VIDEODRIVER=offscreen` also works but is slower (719 ms). Both give the same pixels.
- Input comes from a replay file; the game state is printed as JSON at exit, so the fingerprint can be compared.
- Perf is measured as:
  - **`work_units`**: a counter in `JS_SetInterruptHandler`, which QuickJS calls every N bytecode branches or calls.
    It is identical on x86 and ARM (211 for the toy game, 1,201 for the bench).
  - **callgrind Ir** (`setarch -R valgrind --tool=callgrind`): 682 to 693 M, with about 1% run-to-run noise, so gate
    at +5%.
- The QuickJS-WASM unit layer is `quickjs-emscripten` in Node. It runs the same bundle with host functions in about
  300 ms and reports the same state. Its leak assertion on dispose caught two handle leaks in the spike, which makes it
  a useful shim test: it fails if the bridge leaks JS values.

### L3: ARM fidelity

- **Cross-compiling.** Two routes worked here:
  1. Ubuntu `gcc-arm-linux-gnueabihf` 13.3, `-static -mcpu=cortex-a7 -mfpu=neon-vfpv4 -mfloat-abi=hard`. Runs with
     plain `qemu-arm-static ./bin`.
  2. **The real Miyoo toolchain**, i.e. the tarball behind `union-miyoomini-toolchain`:
     `github.com/shauninman/miyoomini-toolchain-buildroot/releases/download/v0.0.3/miyoomini-toolchain.tar.xz`.
     GCC 8.3.0 (Arm 8.3-2019.03), glibc 2.28, dynamic. Run it with `qemu-arm-static -L <sysroot> ./bin`.
     QuickJS-ng (2026-12-03 HEAD) built with GCC 8.3 without changes.

  Use the toolchain tarball directly. The Docker image (`union-miyoomini-toolchain`, `FROM debian/eol:buster-slim`)
  only wraps that tarball, so docker isn't needed.
- **Determinism.** Frames from both ARM builds have the same sha256 as x86
  (`2ce7030d…bb03` at tick 299). The state JSON and `work_units` also match.
- **Perf.** Wall time under qemu is noisy (524 to 728 ms for the same run, about ±20%), so don't gate on it. Gate on
  `work_units` (exact) and on x86 callgrind Ir. qemu TCG plugins (`libinsn`) would give exact ARM instruction counts,
  but Ubuntu builds qemu without plugin support. Building qemu from source with `--enable-plugins` is an optional
  later ticket.
- **Memory (128 MB device).** Two working caps:
  - `OGM_MEM_KB=131072`, i.e. `JS_SetMemoryLimit`. A leaking bundle failed cleanly with
    `InternalError: out of memory` and exit 2.
  - `docker run --platform linux/arm/v7 -m 128m --memory-swap 128m`. The same leak was `Killed` by the cgroup OOM.
    This cap also counts qemu's own JIT memory, so it is stricter than the device; budget JS at 64 MB.

  `ulimit -v` doesn't work with qemu-user (see the table above).

### L4: libretro route

- `apt-get install retroarch retroarch-dev` works (1.18.0). `libretro.h` is at
  `/usr/include/libretro-common/libretro.h`.
- A minimal core (`ogm_libretro.c`, appendix B) wraps the same QuickJS runtime: XRGB8888 640x480, joypad mapped to
  the button mask. It loads `game.js` as content.
- Headless run:
  `retroarch -c ra.cfg -L ./ogm_libretro.so game.js --max-frames=300 --max-frames-ss --max-frames-ss-path=out.png`
  with `video_driver/audio_driver/input_driver/menu_driver = "null"`. The screenshot was 640x480 and **identical to
  the native framebuffer** (PIL diff bbox `None`).
- Scripted input under RetroArch only comes through its own `.bsv` replays (`-P`, `--eof-exit`), which have to be
  recorded first. For OGM replays, a **~100-line custom frontend** (dlopen the core, feed `input_state` from the
  replay, dump `video_cb` frames) is simpler and fully deterministic. Recommended for CI; keep RetroArch as a
  compatibility smoke test.
- Why libretro matters: spruce ships RetroArch, MinUI's `minarch` is a libretro frontend, and Onion is built on
  RetroArch. One core covers all three firmwares, plus save states and in-game menus for free.

### L5: SD-card image simulation

`sd/sdcard.py` (appendix C) assembles the export into temp roots:

| Firmware | Path | config.json |
|---|---|---|
| spruce, Onion | `App/<slug>/{launch.sh, config.json, icon.png, bin/ogmrt, game.js}` | `label`, `icon`, `launch`, `description`; spruce adds optional `hideInSimpleMode` (`App/-OTA/config.json`) |
| MinUI | `Tools/miyoomini/<Name>.pak/launch.sh` (pattern of `skeleton/EXTRAS/Tools/miyoomini/*.pak`) | none |

The validator checks:

- FAT-safe names and the 4 GiB per-file limit;
- `#!/bin/sh` with LF endings;
- the exec bit (FAT ignores it, but zips and ext images keep it);
- `config.json` keys and that the launch target exists;
- a 32-bit ARM ELF header (e_machine 0x28) on `bin/ogmrt`;
- a total size budget.

Results: all three layouts passed, and a negative fixture caught CRLF, a missing exec bit and an x86/non-ELF binary.

**End to end:** the spruce root was mounted at `/mnt/SDCARD` in an armv7 Alpine container (`-m 128m`) and
`sh /mnt/SDCARD/App/dot-chase/launch.sh <replay> 300 299:/mnt/SDCARD/shot.ppm` ran. It produced the same frame
sha256 as every other layer.

### L6: sync simulation

`sync/fake_api.py` (appendix D, stdlib only) serves:

- `GET /v1/games/<id>/latest`, returning `{build,url,sha256,bytes}`;
- `POST /v1/scores`, idempotent on `idempotencyKey` (a repeat returns `{"dup":true}`);
- `GET /v1/scores`;
- `POST /__fault` with `{"fault":"500"|"slow"|null}`.

All of these were verified with curl here. Point the runtime's update and score client at it with an env var such as
`OGM_API=http://127.0.0.1:PORT`. Docker containers reach it with `--network host`. The schema should come from the
sibling `saves-scores-sync.md` research when the API is designed.

## Exact commands that worked here

```bash
# toolchains (about 3 minutes)
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
  qemu-user-static gcc-arm-linux-gnueabihf libc6-dev-armhf-cross libsdl2-dev retroarch retroarch-dev
git clone --depth 1 https://github.com/quickjs-ng/quickjs.git            # HEAD 6ec2310 (2026-12-03)
curl -sSL -o tc.tar.xz https://github.com/shauninman/miyoomini-toolchain-buildroot/releases/download/v0.0.3/miyoomini-toolchain.tar.xz && tar xf tc.tar.xz

QS="$Q/quickjs.c $Q/libregexp.c $Q/libunicode.c $Q/dtoa.c"
gcc -O2 -I$Q -o ogmrt-x86 ogmrt.c $QS -lm -lpthread                                    # about 24 s
gcc -O2 -DWITH_SDL -I$Q $(sdl2-config --cflags) -o ogmrt-x86-sdl ogmrt.c $QS $(sdl2-config --libs) -lm -lpthread
arm-linux-gnueabihf-gcc -O2 -mcpu=cortex-a7 -mfpu=neon-vfpv4 -mfloat-abi=hard -static -I$Q -o ogmrt-armhf ogmrt.c $QS -lm -lpthread
$TC/usr/bin/arm-linux-gnueabihf-gcc -O2 -marm -mtune=cortex-a7 -mfpu=neon-vfpv4 -mfloat-abi=hard -I$Q -o ogmrt-miyoo ogmrt.c $QS -lm -lpthread

./ogmrt-x86 game.js replay.txt 300 299:x86.ppm
SDL_VIDEODRIVER=dummy ./ogmrt-x86-sdl game.js replay.txt 300 299:sdl.ppm
qemu-arm-static ./ogmrt-armhf game.js replay.txt 300 299:arm.ppm
qemu-arm-static -L $TC/usr/arm-linux-gnueabihf/sysroot ./ogmrt-miyoo game.js replay.txt 300 299:miyoo.ppm
OGM_MEM_KB=131072 qemu-arm-static ./ogmrt-armhf leak.js replay.txt 300                # InternalError: out of memory
setarch -R valgrind --tool=callgrind --callgrind-out-file=/dev/null ./ogmrt-x86 game.js replay.txt 300   # Collected : ~6.8e8

# docker + armv7 containers
dockerd &                                        # run_in_background; rm -f /var/run/docker.pid first if restarting
mount -t binfmt_misc binfmt_misc /proc/sys/fs/binfmt_misc
echo ':qemu-arm:M::\x7f\x45\x4c\x46\x01\x01\x01\x00\x00\x00\x00\x00\x00\x00\x00\x00\x02\x00\x28\x00:\xff\xff\xff\xff\xff\xff\xff\x00\xff\xff\xff\xff\xff\xff\xff\xff\xfe\xff\xff\xff:/usr/bin/qemu-arm-static:F' > /proc/sys/fs/binfmt_misc/register
docker run --rm --platform linux/arm/v7 -m 128m --memory-swap 128m -v $SD:/mnt/SDCARD alpine:3.20 \
  sh /mnt/SDCARD/App/dot-chase/launch.sh /mnt/SDCARD/replay.txt 300 299:/mnt/SDCARD/shot.ppm

# libretro
gcc -O2 -fPIC -shared -I/usr/include/libretro-common -I$Q -o ogm_libretro.so ogm_libretro.c $QS -lm -lpthread
HOME=$PWD/home retroarch -c ra.cfg -L ./ogm_libretro.so game.js --max-frames=300 --max-frames-ss --max-frames-ss-path=$PWD/out/ra-300.png

# browser twin and QuickJS-in-Node
node pw.mjs replay.txt x86.ppm 1      # {"diffPixels":0,...}
node qjs-node.mjs game.js replay.txt  # same state as native
```

Measured parity: frame sha256 at tick 299 was `2ce7030d320cfb4c9ae244407477d99de499c1463a9fbaf42f24f0bf8d55bb03` for
x86, x86+SDL dummy, armhf static, Miyoo-toolchain armhf and the Docker/SD run. RetroArch (no input, frame 300) matched
native no-input. Chromium matched with 0 differing pixels.

## What didn't work, or isn't worth it

| Attempt | Outcome |
|---|---|
| `ulimit -v` with qemu-user | Fails to start (guest_base / JIT buffer). Use a cgroup via Docker `-m`, or the QuickJS heap cap |
| qemu instruction counting (`-plugin libinsn.so`) | Not built into Ubuntu qemu 8.2. Needs a source build |
| Wall-clock perf under qemu | ±20% noise; no gate |
| CDP CPU throttling as a device model | Wrong engine: V8 JIT vs QuickJS interpreter is about 10x. Smoke test only |
| `SDL_VIDEODRIVER=offscreen` | Works but about 10x slower than `dummy`; use `dummy`, or no SDL at all in tests |
| SDL2 from the Miyoo sysroot | Absent (SDL 1.2 only). Vendor SDL2 or use fbdev/SDL1.2 presenters |
| Running a JS memory cap of 40 KB | The spike segfaulted (no NULL check on `JS_NewContext`). The real runtime must handle allocation failure at startup |
| WebFetch of review and spec sites | Hosts not allowed in this session; facts come from WebSearch summaries plus firmware source code |
| `gh api` against firmware repos | Refused (not session repos); `git clone --filter=blob:none` worked instead |

## Sources

| Source | Used for | How obtained |
|---|---|---|
| https://github.com/shauninman/MinUI (HEAD 2025-11-27): `workspace/miyoomini/platform/platform.h:105-118`, `platform.c:208-209,569`, `README.md:84-87`, `skeleton/EXTRAS/Tools/miyoomini/*.pak` | 752x560 vs 640x480, MY285 = Mini Flip, `.pak` layout | git clone (fetched) |
| https://github.com/spruceUI/spruceOS (HEAD 2026-12-10): `App/ButtonReader/devices/MiyooMini.json`, `App/PyUI/main-ui/devices/miyoo/mini/miyoo_mini_flip_specific_model_variables.py`, `App/-OTA/config.json`, `Emu/PORTS/config.json`, `Emu/NDS/libs_MiyooMini/libSDL2-2.0.so.0` | Flip in the miyoomini family (SSD202D, armhf), 752x560, App config format, vendored SDL2 | git clone (fetched) |
| https://github.com/OnionUI/Onion (HEAD 2026-01-21): `static/build/App/PackageManager/config.json` | Onion App config format; no MY285 references | git clone (fetched) |
| https://github.com/shauninman/union-miyoomini-toolchain: `Dockerfile`, `support/setup-toolchain.sh`, `setup-env.sh` | Toolchain URL v0.0.3, paths `/opt/miyoomini-toolchain`, CROSS_COMPILE | git clone + WebFetch (fetched) |
| https://github.com/shauninman/miyoomini-toolchain-buildroot/releases/download/v0.0.3/miyoomini-toolchain.tar.xz | GCC 8.3 / glibc 2.28 / SDL1.2 sysroot | downloaded, 279 MB |
| https://github.com/quickjs-ng/quickjs (6ec2310, 2026-12-03) | Runtime engine | git clone |
| https://www.npmjs.com/package/quickjs-emscripten (0.32.0) | QuickJS in Node for shim unit tests | npm install |
| retrohandhelds.gg, androidauthority.com, steamdeckhq.com, yankodesign.com Mini Flip pages | 750x560 2.8" panel, SSD202D, 128 MB DDR3 | WebSearch summary only (WebFetch blocked) |
| https://www.cnx-software.com/2021/12/03/portable-game-console-runs-retroarch-on-sigmastar-ssd202d-processor/ , https://retroabxy.com/miyoo-mini-v1 | SSD202D = 2x Cortex-A7 @1.2 GHz, no GPU; no benchmark numbers available | WebSearch summary only |
| https://xk9274.github.io/library/miyoo/compiling/hello-miyoo | Community use of union-miyoomini-toolchain `make shell` | WebSearch summary only |
| https://hub.docker.com/r/savant/minui-toolchain , https://hub.docker.com/r/miyoocfw/toolchain | Alternative toolchain images (not used) | WebSearch summary only |
| Repo: `packages/host/src/replay.ts`, `replay-runner.ts`, `playwright.config.ts`, `packages/gm-verify/src/{browser.ts,perf.ts,qa/player.ts,replay.ts}`, `.github/workflows/ci.yml` (`GM_VERIFY_SOFTWARE_GL`) | Existing replay format, fingerprinting, CDP throttling, fake gamepad, SwiftShader args | read |

## Recommended tickets

Every ticket must be verifiable in a cloud container. Wave order: T1 and T2 can run in parallel; T3 needs T2; T4 and
T5 need T2; T6 needs T5; T7 can run any time; T8 needs T3.

**T1. Browser twin device profiles and fake Miyoo pad (L1)**

- Goal: run any export in Chromium at 640x480 and 752x560, with a standard-mapping fake pad and replay stepping.
- Files: `packages/gm-verify/src/perf.ts` (aliases), a new `packages/gm-verify/src/handheld/{profile.ts,pad.ts}`, and
  the reused init script from `qa/player.ts`.
- Acceptance:
  - `gm verify handheld --dist <dist> --replay <r.json> --size 752x560` writes `frame-<tick>.png` and
    `state.json`;
  - the fingerprint equals the browser recording's keyframe.
- Test plan: vitest for the profile table; a Playwright spec on the template game with a 300-tick replay
  (golden: 0 differing pixels at threshold 0.1).

**T2. `ogmrt` headless core with framebuffer dump and replay input (L2)**

- Goal: a C runtime (QuickJS-ng pinned + software 2D canvas subset + input mask + tick loop) with no SDL in the core.
- Files: new `packages/handheld-runtime/` (C sources, CMake with x86 and armhf presets, vendored QuickJS-ng at a
  pinned commit).
- Acceptance:
  - `ogmrt game.js --replay r.bin --ticks N --dump 299:out.png --state-json` runs;
  - a clean error and nonzero exit when the heap cap is hit, including allocation failure at startup;
  - `work_units` is printed.
- Test plan: ctest golden PNG per fixture game; a state-fingerprint test using the same canonical form as
  `replay.ts`; compile with `-Wall -Werror` under GCC 8.3 and 13.

**T3. ARM CI lane under qemu (L3)**

- Goal: build with the Miyoo toolchain (cached tarball, sha256 pinned) and run the T2 goldens under
  `qemu-arm-static -L sysroot`.
- Files: `packages/handheld-runtime/scripts/{fetch-toolchain.sh,test-arm.sh}`, plus a new CI job (ubuntu-24.04, apt
  qemu-user-static).
- Acceptance:
  - frames and state are byte-identical to x86;
  - `work_units` stays within the budget file;
  - the leak fixture exits with OOM at `OGM_MEM_KB=65536`.
- Test plan: run the script in a fresh container from apt alone. Expect about 30 s to compile and under 1 s per
  fixture run.

**T4. Perf regression gate (L2/L3)**

- Goal: deterministic perf budgets per game.
- Files: `packages/handheld-runtime/perf/budgets.json` and `scripts/perf-gate.mjs`.
- Acceptance:
  - fail if `work_units` per 60 ticks exceeds the budget;
  - fail if callgrind Ir (run under `setarch -R`) rises more than 5% over the base commit.
- Test plan: a fixture that doubles per-frame work must fail; one with a no-op change must pass over 3 runs.
- Calibration: one later on-device run fills `msPerWorkUnit` and is optional for CI.

**T5. SD-card layout builder and validator (L5)**

- Goal: `gm export handheld --fw spruce|onion|minui --out <root>` plus `validate`.
- Files: `packages/gm-cli/src/handheld/{layout.ts,validate.ts}`.
- Acceptance: the checks listed in L5, at 640x480 and 752x560 icon sizes. Negative fixtures for CRLF, the exec bit,
  a wrong ELF arch, a missing launch target and a size over budget.
- Test plan: vitest plus a Docker armv7 smoke test (skipped with a reason when `dockerd` can't start) that runs
  `launch.sh` and compares the frame hash.

**T6. libretro core plus a minimal deterministic frontend (L4)**

- Goal: `ogm_libretro.so` from the T2 core, and `ogm-retro-run` (dlopen, replay to `input_state`, dump `video_cb`).
- Files: `packages/handheld-runtime/libretro/`.
- Acceptance:
  - frames match T2 for the same replay;
  - RetroArch smoke test (`retroarch -c ra.cfg --max-frames=300 --max-frames-ss`) produces a matching no-input frame.
- Test plan: apt `retroarch` in CI, the null driver config from appendix B, and an armhf core build under T3.

**T7. Fake OGM handheld API (L6)**

- Goal: a local server for update checks and score sync, with fault injection and idempotency.
- Files: `packages/gm-verify/src/handheld/fake-api.ts`, or Python in `tools/`, following the sibling sync research.
- Acceptance:
  - the runtime client handles 200, 404, 500 and a slow response with timeout and retry;
  - scores are not double-posted.
- Test plan: unit tests for the server; T2 runtime integration with `OGM_API`; the T5 Docker run with
  `--network host`.

**T8. Cross-layer parity check (all layers)**

- Goal: one command runs a replay through L1, L2 and L3 (and L4 when built) and diffs the fingerprints and frames.
- Files: `packages/gm-verify/src/handheld/parity.ts`.
- Acceptance: a report listing each layer, its frame hash, state fingerprint and work units; nonzero exit on any
  mismatch.
- Test plan: the template game plus an intentionally nondeterministic fixture (uses `Date.now()`), which must fail
  with the tick of first divergence.

## Appendix A: browser twin essentials (L1)

```js
// addInitScript: fake standard pad, d-pad 12..15 driven by window.__pad bitmask
window.__pad = 0;
const pad = () => ({ id: 'OGM Miyoo Mini Flip (fake)', index: 0, connected: true, mapping: 'standard',
  timestamp: performance.now(), axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 17 }, (_, i) => { const on = i >= 12 && i <= 15 && (window.__pad >> (i - 12)) & 1;
    return { pressed: !!on, touched: !!on, value: on ? 1 : 0 }; }) });
Object.defineProperty(Navigator.prototype, 'getGamepads', { value: () => [pad(), null, null, null], configurable: true });
// page: gm.clear/fillRect onto a 640x480 2D canvas; window.__step(n) calls tick(t++) n times.
// test: newPage({viewport:{width:640,height:480},deviceScaleFactor:1}); CDP Emulation.setCPUThrottlingRate;
//       canvas locator screenshot -> pixelmatch(native PPM, threshold 0.1).
```

## Appendix B: RetroArch null config and core shape (L4)

```ini
video_driver = "null"
audio_driver = "null"
input_driver = "null"
input_joypad_driver = "null"
menu_driver = "null"
video_gpu_screenshot = "false"
savestate_auto_load = "false"
config_save_on_exit = "false"
pause_nonactive = "false"
```

What the core does:

- `retro_load_game` sets `RETRO_PIXEL_FORMAT_XRGB8888`, evaluates the JS content in QuickJS and caches `tick`.
- `retro_run` polls, maps `RETRO_DEVICE_ID_JOYPAD_{UP,DOWN,LEFT,RIGHT}` to the mask, calls `tick(t++)` and then
  `video_cb(fb,640,480,640*4)`.
- `need_fullpath=true`, `valid_extensions="js"`.

## Appendix C: SD layout rules checked (L5)

- spruce/Onion: `App/<slug>/config.json` must include `label` and `launch`, and should include `icon` and
  `description`.
- MinUI: `Tools/miyoomini/<Name>.pak/launch.sh`.
- `launch.sh`: `#!/bin/sh`, `cd "$(dirname "$0")"`, `LD_LIBRARY_PATH=$PWD/lib`, `exec ./bin/ogmrt game.js "$@"`.
- `bin/ogmrt` must be a 32-bit ARM ELF.
- Names must be ASCII and FAT-safe; each file under 4 GiB; the total under budget.

## Appendix D: fake API routes (L6)

| Route | Behaviour |
|---|---|
| `GET /v1/games/:id/latest` | `{build,url,sha256,bytes}` or 404 |
| `POST /v1/scores` | 201, or `{"dup":true}` on a repeated `idempotencyKey` |
| `GET /v1/scores` | List of posted scores |
| `POST /__fault` | `{"fault":"500"\|"slow"\|null}` |

Spike sources are in scratch only, and scratch can be wiped:
`/tmp/claude-0/-home-user/416f706f-ffe4-5e10-af62-c59e83e1b002/scratchpad/harness/` (`rt/ogmrt.c`, `rt/game.js`,
`lr/ogm_libretro.c`, `lr/ra.cfg`, `web/pw.mjs`, `web/qjs-node.mjs`, `sd/sdcard.py`, `sync/fake_api.py`).
