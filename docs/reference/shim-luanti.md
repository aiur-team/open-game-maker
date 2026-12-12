# Luanti family adapter (experimental)

`@gm/sdk/shim-luanti` contains the shared launch and world-archive logic for experimental Mineclonia and VoxeLibre
forks. The desktop play/save spike still needs a game build, binary save integration (#1386) and a verified native
pause. OGM play has an [opt-in isolated document](external-game-import.md#emscripten-browser-artifacts). The pinned
port's worker startup still needs verification under that document's sandbox and policies. This adapter targets
desktop solo play.

## Pinned port and build

The adapter targets `paradust7/minetest-wasm` revision `9d33f63176aa4d46c069274610b148a13b03c00f` and its Luanti fork
revision `27e23e447ba6e0d0c67bd9e63aac19c703d1f3c0`. Apply
`packages/sdk/src/shim-luanti/port-integrity.patch` to that engine source before building. The unpatched port
signals pack completion even after extraction fails; the patch reports pack failures and rejects archive warnings. It
also reports incomplete world exports and restores, including directory read failures. The adapter rejects a missing
or failed pack status. The patch must be rebuilt into the engine, not applied to its generated JS.

The host must package its own pinned base and game packs, licence notices and corresponding sources. The adapter does
not fetch game content. Only install build-controlled packs: the port's pack extractor is not a safe general-purpose
upload endpoint. The original build links an end-of-life OpenSSL version and network shims; a releasable solo recipe
still needs to remove them and prove that it builds and runs. Do not expose a public game build until its per-file
licence and asset notices have been checked.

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
the game canvas. `launch` fails before initializing the runtime when any feature is absent. Detection does not prove a
context can be created, that enough memory exists, that a world rendered, or that a browser is supported. Startup uses
memory storage, installs the packs and any restored world, then starts the engine and waits for its first frame. That frame is not evidence that the world has finished initializing; wait for a
separately verified game-ready signal before capturing. The world is passed as `/luanti/worlds/<name>`, the same directory used by the port's archive functions.

## World saves

Saves contain a zip and exact engine revision, game ID, game revision and world name. A mismatch or an archive larger
than the configured limit is rejected before startup. Restore checks the archive's world name and refuses to overwrite
an existing directory. This conservative rule deliberately rejects upgrades and rollbacks until each game has tested
migration rules. Use only authenticated, trusted archives from a compatible build: a compressed byte limit alone does
not bound the expanded archive size. Do not expose arbitrary world uploads until native extraction has resource limits.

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

## Verification before support

On an isolated desktop Chromium host, build the pinned port with the patch and a pinned Mineclonia pack. Record build
and pack sizes, time to first frame and peak memory. Generate a world, walk, dig, place, craft, open inventory, complete
a day/night cycle and travel 500 nodes. With verified native quiescence, export, reload and restore twice; confirm
position, inventory and terrain and record archive sizes after 5 and 30 minutes. Repeat with VoxeLibre using its own
pinned pack and world. Also verify pack-install success and failure, damaged or warning-producing world restores, and an injected directory-read
failure during export. Test the isolated OGM frame, shutdown and unsupported-browser failure, and verify that the
network-free build starts. Stop if desktop boot or play fails. These are manual acceptance checks, not results from the
synthetic SDK tests.
