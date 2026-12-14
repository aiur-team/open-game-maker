# Luanti family adapter (experimental)

`@gm/sdk/shim-luanti` contains the shared launch and world-archive logic for a Luanti WASM game fork. It is preparation
for Mineclonia and VoxeLibre. Use the [desktop spike runbook](../ops/luanti-desktop-spike.md) for the pinned build,
pack staging and play/save acceptance checks. Verify worker startup in OGM's
[opt-in isolated play document](external-game-import.md#emscripten-browser-artifacts), binary save integration (#1386)
and native live pause during the spike. The adapter targets desktop Chromium and solo play.

## Pinned port and build

The adapter targets `paradust7/minetest-wasm` revision `9d33f63176aa4d46c069274610b148a13b03c00f` and its Luanti fork
revision `27e23e447ba6e0d0c67bd9e63aac19c703d1f3c0`. Apply `port-integrity.patch`, then `port-exit-save.patch` from
`packages/sdk/src/shim-luanti/` to that engine source before building. The integrity patch reports pack failures,
rejects archive warnings and bounds world extraction and export. The exit-save patch archives only after a successful
engine shutdown. Both patches go into the native build. The adapter rejects a missing or failed pack status.

The host must package its own pinned base and game packs, licence notices and corresponding sources. The adapter does
not fetch game content. Only install build-controlled packs. The solo recipe removes curl, OpenSSL and the browser
proxy path while keeping the engine's in-process UDP loopback. Its WASM build and boot remain desktop spike checks.
Complete the licence and per-file notice audit before serving a public game build.

## Embedding contract

The game frame owns a dedicated canvas and the classic-script WASM runtime. Install the functions in
`adapter.callbacks` as globals before loading that script, supply the remaining port callbacks used by the selected
build, and call `adapter.launch(...)` from the port's `emloop_ready` callback. Before creating the script element, call
`loadLuantiRuntime(detectLuantiFeatures(), () => loadEngineScript())`, where `loadEngineScript` is the host's bounded,
same-origin loader. Handle its load failure and timeout in the host. This preflight is required because an unsupported
engine can fail before `emloop_ready`; `launch` also checks the features again inside the frame. Use a freshly created frame for each
session and destroy it after exit or any failed launch, including a timeout. A timeout does not terminate the engine's
workers. The host owns frame loading, viewport, input, audio and disposal; this helper does not implement those seams.

Pass `createLuantiAdapter` a game ID, exact game and engine revisions, a world name, a save size limit supported by the
chosen storage path, and a timeout. The IDs and world name must be simple letters, digits, underscores or hyphens. Supply
base and game packs in installation order and a `LuantiMemory` view of the port's `Module.cwrap`, `_malloc`, `_free`,
`HEAPU8` and `HEAPU32`. The heap accessors must return the current view, not a cached one. The port takes ownership of
allocated pack and upload bytes; its asynchronously consumed command arguments remain allocated until it reports exit.

`detectLuantiFeatures()` checks isolation, shared memory, JSPI, OffscreenCanvas and WebGL2 without taking a context from
the game canvas. Add `luantiManifestFields` to the pinned build's game manifest. Its `wasmRuntime` field declares the
shared OGM preflight requirements and `luantiRuntime` records JSPI, OffscreenCanvas and the 2,013,265,920-byte initial
WASM heap. Measure total peak memory separately. Startup uses memory storage, installs the packs and any restored
world, then starts the engine and waits for its first frame. Wait until the world has finished initializing before
capturing. The world path is `/luanti/worlds/<name>`, the same directory the port uses for archives.

## World saves

Saves contain a zip and exact engine revision, game ID, game revision and world name. A mismatch or an archive larger
than the configured limit is rejected before startup. Restore checks the archive's world name and refuses to overwrite
an existing directory. This conservative rule deliberately rejects upgrades and rollbacks until each game has tested
migration rules. Use only authenticated, trusted archives from a compatible build: a compressed byte limit alone does
not bound the expanded archive size. The native patch limits a world archive to 128 MiB of expanded file data, 4,096
entries and paths up to 1,024 bytes and 16 components. Export uses the same limits so the port can restore the worlds
it exports. The compressed payload must also fit `maxWorldBytes`.

`exitAndCapture()` requests the engine's normal shutdown. Once `main2()` returns successfully, the port streams the
world archive before Emscripten tears down the filesystem. The SDK requires both the completed archive and exit status
zero. Keep the frame alive until the promise settles and recreate it before restoring. On timeout, destroy the frame
and its workers. The restore check on a real world determines whether the saved player and map state is consistent.

`capture(withQuiescentWorld)` copies the port's temporary zip chunks and rejects an oversized or failed archive instead
of truncating it. Its callback must hold the engine's **native** single-player simulation paused and its writes flushed
for the whole capture. If capture times out or the wrapper abandons an active capture, the port has no cancellation signal: the wrapper must
destroy the game
frame and its workers before allowing the pause to end, and the adapter cannot be reused. The upstream port does not
currently expose a verified pause/flush operation; a host overlay,
JavaScript pause flag, or `gm-pause` event alone is insufficient. Do not wire this method to production saves until a
native quiescence mechanism and restore consistency pass the real-game spike. Memory storage is lost when the frame
closes, so it must not be offered as durable storage on its own. The SDK helper does not upload archives or create a
cloud-save bridge.

The [desktop spike runbook](../ops/luanti-desktop-spike.md) records the manual play, export and restore steps and the
stop rule. Complete them before claiming support.
