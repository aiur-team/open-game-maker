# Handheld runtime

`ogmrt` runs single-file JavaScript bundles in QuickJS-ng with a 60 Hz simulation clock and an XRGB8888 framebuffer. The default logical size is 320×240.

## Build and test

Run these commands from `packages/handheld-runtime` with CMake 3.25 or later and a C compiler.

```sh
cmake --workflow --preset x86
```

The release executable is `build/x86/ogmrt`. The `x86-debug` configure, build and test presets use AddressSanitizer and UndefinedBehaviorSanitizer.

The `armhf-gnu13` presets build a static ARM executable in `build/arm-gnu13` with the GNU arm-linux-gnueabihf cross compiler. The Miyoo presets build a dynamic executable in `build/arm` with GCC 8.3.0.

```sh
cmake --preset armhf-gnu13
cmake --build --preset armhf-gnu13
ctest --preset armhf-gnu13
```

```sh
toolchain_env=$(./scripts/fetch-toolchain.sh) && eval "$toolchain_env"
cmake --preset armhf-miyoo
cmake --build --preset armhf-miyoo
ctest --preset armhf-miyoo
```

The ARM tests use `qemu-arm-static` or `qemu-arm` from `PATH`. The toolchain script checks the archive's SHA-256 before extracting it. `OGM_TOOLCHAIN_CACHE` changes the download directory and `OGM_TOOLCHAIN_DIR` changes the installation directory.

## Replay a fixture

```sh
node scripts/replay.mjs txt2bin test/fixtures/dot-chase.replay.txt build/x86/dot-chase.bin
build/x86/ogmrt test/fixtures/dot-chase.js --test-api --logical 640x480 \
  --replay build/x86/dot-chase.bin --ticks 300 --dump 299:build/x86/dot-chase.png --state-json
```

OGMR v1 replays hold standard-gamepad button masks until the next record. Each text line contains a tick and an unsigned mask, with optional `#` comments. Use `bin2txt` to read a binary replay back as text. Replays ending in `.json` are exposed to a host shim as `ogm.replayRecord`.

- `--game <dir>` resolves the entry and logical size from `portable.json` or `ogmpak.json`, with `game.js` as the default entry. With `--host <host.js> --game <dir>`, the host loads the game from the bundle-relative `ogm.entry`. With a positional bundle path, the runtime evaluates the host first and then the bundle.
- `--player` runs the library bundle at 2× across the whole 640×480 or 752×560 panel. With the headless presenter, `--screen` chooses the panel size. An explicit `--logical` overrides that sizing.
- `--ticks <N>` defaults to 600. Use `--ticks 0` to run until the bundle calls `ogm.exit(code)`.
- `--dump <tick>:<path>` can be repeated. Use `.png` or `.ppm` and zero-based tick indices.
- `--dump-screen <tick>:<path>` dumps the 2× RGB565 output as a PNG or PPM. Use `--screen 640x480` (the default) or `--screen 752x560`. Add `--rotate180` to turn the output by 180°.
- `--state-json` prints the final state and its fingerprint. `--trace <file>` writes one fingerprint per tick, including its calculation in the tick's work units. `--stats-json <file>` writes the run summary. `--quiet` suppresses per-window performance lines.
- `--seed <u32>` defaults to 1. `OGM_EPOCH_MS` overrides the virtual Date epoch. `--real-time` uses the host clock and QuickJS's default random generator.
- `--worker-sync` runs each worker message inline in a separate JavaScript runtime. The worker's clock follows the simulation tick, and its random sequence uses the run seed. Use this mode for replay and parity checks.
- `OGM_MEM_KB` sets the JavaScript heap cap in KiB. An uncaught out-of-memory error exits with status 3.

After building `build/x86/ogmrt` and running `pnpm --filter @gm/device-sync... build`,
run `pnpm test:player` to compare the library and settings replays with their
checked-in RGB565 frames, verify the confirm mappings and scan the save QR replay. Run
`node test/player/goldens.mjs --refresh` after building the JS bundle to update
the frames. For ARM, set `OGM_RUNTIME_TEST_BINARY` and
`OGM_RUNTIME_TEST_EMULATOR` to the runtime and qemu executables. Set
`OGM_RUNTIME_TEST_SYSROOT` when the ARM runtime needs shared libraries. Run `node test/player/browser.mjs`
from this package to compare the same library and settings states in Chromium.
Set `OGM_PLAYER_EVIDENCE` to retain the browser comparison images.

## Mini canvas

The runtime exposes the [Mini rendering subset](../sdk/src/mini/SUBSET.md) through
`ogm.canvas`, `ogm.loadImage(path)` and `ogm.registerBitmapFont(definition, atlas)`.
Close images when their pixels are no longer needed. `OGM_IMAGE_KB` sets the
decoded pixel budget in KiB and defaults to 24576. `ogm.__imageBytes()` reports the
current decoded byte count.

Hosts can draw into a transparent framebuffer with `ogm_gfx_layer_*` and pass
it as the overlay to `ogm_present_rgb565_overlay`. Presentation composites the
overlay without changing the game framebuffer.

Run `pnpm test:browser` from this package to compare the same conformance pages
in ogmrt and Chromium. Install Chromium with `pnpm exec playwright install chromium`.
After an SDK subset change, regenerate the checked-in header with
`node scripts/gen-subset.mjs > src/bind/subset_gen.h`.

## Miyoo Mini and Mini Flip

Stage an SD-card tree from the pinned `armhf-miyoo` build and a directory
containing the Player's `host.js` and `player.js` bundles. Build the bundled
curl first so Wi-Fi sync works on firmware that ships without curl.

```sh
./scripts/build-curl.sh
./scripts/stage-miyoo.sh --version 0.3.0 --ogmrt build/arm/ogmrt \
  --js /path/to/player-js --out build/card --pak --zip
```

Copy the staged `App` and `OGM` directories to the card root, or extract the
ZIP there. `App/OGM/launch.sh` reads the installed version from
`OGM/runtime/current`. The versioned tree holds the executable, the firmware
launcher, JS bundles, the Miyoo profile, and the updater with curl and the
Mozilla CA bundle. Staging reads curl from `out/bin/curl` by default or from
the path passed with `--curl`. `--pak` and `--zip` write archives next to the
staged card directory. Run `./scripts/refresh-cacert.sh` to refresh the
bundled CA certificates for a new Player release.

On the device, the launcher defaults to `OGM_PRESENTER=fbdev`, leaves the
firmware's video mode in place, and opens `/dev/input/event0` without grabbing
it. Set `OGM_PRESENTER=sdl2` to try the firmware's SDL2 driver or `none` for
headless use. Set `OGM_ROTATE=0` or `180` to override the presenter's rotation.
The standalone CLI defaults to headless and accepts `--presenter`,
`--input <device>`, or `--input-replay <file>`. Raw input replay lines contain
`tick code value` in tick order, with value 1 for press and 0 for release.
`ogm.input.drain()` supplies those raw events to the host. The host applies the
staged profile and calls `ogm.input.setPadMask()`.

`ogm.fs` uses absolute paths below `OGM_ROOT`, `OGM_APP` or `OGM_RUN`.
`ogm.sys` supplies device status, the wall clock and random bytes. Set
`OGM_AUDIO=null` to bypass OSS. The runtime opens the selected sink and
negotiates its sample rate. The HX-10 mixer supplies the PCM callback.

```sh
./test/pkg-run.sh build/arm/ogmrt "$OGM_MIYOO_SYSROOT"
OGM_PRESENTER=sdl2 LD_LIBRARY_PATH=/path/to/armhf/sdl2 \
  ./test/pkg-run.sh build/arm/ogmrt "$OGM_MIYOO_SYSROOT"
```

The second test uses the SDL dummy video driver and requires a compatible ARM
SDL2 shared library. Both commands compare the runtime's frame to the same
checked-in golden.

### Wi-Fi updates

The Player can claim a personal export's `OGM/pair.json` once Wi-Fi is up.
It stores the device credential in `OGM/data/credential.json`. Downloads run
alongside the library through a request-file daemon. Each verified game or
runtime pak stays staged until the next launch or a press of **Update all**.
The launcher keeps the previous runtime and rolls back after two failed trial
starts. The filesystem API reserves pairing, boot, and update files for the
Player.

The Player bundle calls `applyStagedOnStart()` before drawing the library,
polls the network client on its tick, and calls `markHealthy()` two seconds
after the first library frame. An install result with `restart: true` asks the
bundle to exit with code 75.

```sh
sh test/update/rollback.sh
sh test/update/flow.sh build/x86/ogmrt
sh test/update/flow.sh build/arm/ogmrt /path/to/qemu-arm-static "$OGM_MIYOO_SYSROOT" out/bin/curl
sh test/update/docker-smoke.sh build/arm/ogmrt /path/to/qemu-arm-static out/bin/curl
```

The flow uses a loopback fake API, the headless Player fixture, and the real
launcher and pak tools. The Docker smoke uses the same flow in an armv7
container with a 128 MiB limit.

### Blobs save QR pilot

On a paired Player, open **Settings → Players**, choose the local profile, and
open **Export Blobs save**. Choose **Autosave** or a numbered slot. For a single
QR, scan with the phone camera. If the Player shows **Open scanner on phone**,
scan the stationary link, open the in-page scanner, and select **Start frames**
on the Player. Keep the Mini offline and the phone online. Use **Cancel** to
return to the same slot. Export leaves the local save available.

When staging the pilot card, write the paired instance's HTTPS web app origin
as one line in `OGM/app-origin`. The phone opens `/connect/save-claim` on that
origin. Deploy the phone claim page before piloting the transfer.

The full static URL must fit 213 bytes. A numbered export holds up to 2,292
envelope bytes in 12 frames, with an initial dwell of 250 ms per frame. The
record also has a 65,536-byte uncompressed limit. Use Wi-Fi sync above either
record limit. Before offering SD import for Blobs, verify that the web card
reader and import API accept a signed Blobs match with its RNG seed intact.
Keep saves and QR images private during the pilot.

## Mini game host

`pnpm --filter @ogm/handheld-runtime build` writes `dist/host.js`. The Player
launches it with `ogmrt --host dist/host.js --game <installed-game-directory>`.
The launcher supplies `OGM_ROOT` for the card and `OGM_RUN` for the session.
The game sees `canvas`, `loadImage`, `registerBitmapFont`, and the ordinary SDK
bridge in its Mini realm. The Player keeps the native `ogm` object in the host
closure. Mini SDK games can use `host.worker` for one bundle-local worker.

Menu and Start open the pause overlay. A lid close or Power requests a save and
allows up to 250 ms for its acknowledgement. The Player retains the previous
save if the acknowledgement misses that deadline. Opening the lid shows the
paused game. Local saves, score records, and per-session frame and heap
measurements go into the existing card data directory.

After building the x86 runtime and workspace packages, run
`pnpm --filter @ogm/handheld-runtime test:host` to exercise the same SDK fixture
in ogmrt and Chromium. To use a separate x86 build, set `OGM_RUNTIME_TEST_BINARY`.
Set `OGM_PLAYER_EVIDENCE` to a writable directory to keep the two native pause
captures. The `--native-only` runner option selects the real ogmrt checks.

## Game worker

`ogm.worker` provides an isolated realm for work such as a CPU opponent's search. Handheld and browser hosts can expose the channel as `HostApi.worker` using the adapters in `js/host/worker.ts`.

Call `worker.start('cpu-worker.mjs')` with a self-contained JavaScript module relative to the game bundle. The module assigns `globalThis.onmessage = ({ data }) => { … }` and calls `postMessage(result)` to publish a reply. The game sends input with `worker.postMessage(view)` and polls `worker.takeMessage()` during its tick. Polling consumes the latest available `{ data }` envelope or returns `undefined` if there is none. A worker failure is reported when polling, and `worker.terminate()` clears the channel so a later match can start a new worker.

Each direction replaces its pending value when a newer one arrives. Messages copy the value at send time using structured clone. The handheld runtime supports plain objects, arrays, Map, Set, Date, ArrayBuffer, typed arrays, and shared references and cycles within those values. Functions throw `DataCloneError`. Use message callbacks and Promise microtasks for portable worker logic.

In ordinary handheld play the worker runs on a separate pthread and uses the second CPU when available. In `--worker-sync` mode the worker handles each send before control returns to the game, so the result is available on the same tick.
