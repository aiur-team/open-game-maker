# Freeciv client and local-worker bridge (experimental)

`@gm/sdk/shim-freeciv` mounts the pinned Freeciv WASM client and connects it to its local server worker. Freeciv is an
integration candidate based on the source build, solo play and save restoration recorded in the
[#1387 viability research](../research/2026-12-10-civ-viability-1387.md). The standalone game and supported catalog entry
require the verification below.

## V1 entry and capabilities

`freecivV1Adapter` implements `ShimAdapterV1<FreecivV1Config, never>` around the existing client and worker bridge;
`mountFreecivClient` and `createFreecivWorkerBridge` keep their existing signatures and behavior. Its `startup`
requires both client startup and a rendered-frame callback from the caller's dedicated-frame `port`. A `listening`
notification or socket handoff alone must not be used as that callback. Startup is bounded by the client timeout,
and disposal stops the bridge, subscriptions and the caller-owned frame. `requestSnapshot()` and `serverExited()`
remain available on the V1 runtime.

The port must provide a genuine native pause of both client and worker, including audio, and destroy the frame on
`dispose`. The pinned build does not yet have a verified worker pause; `Module.wgHeld` alone cannot meet that
requirement. Do not use a no-op pause to claim support.

| V1 capability | Status |
| --- | --- |
| Input | `false`; existing native client input is unchanged and not an OGM host-input proof. |
| Audio | `false`; host audio routing and native pause are unverified. |
| Saves | `false`; the V1 manifest disables saves and V1 host restore is rejected. The legacy `client.restore` and `onSave` paths remain available to their caller. |
| Pause and disposal | Required port callbacks; the pinned server worker still needs a real pause and frame teardown proof. |

`saved` is the only worker message carrying save bytes. A `snapshotted` acknowledgement can arrive without a save or
without identifying a particular save, so the V1 adapter never presents it as a successful capture.
[#1387's viability research](../research/2026-12-10-civ-viability-1387.md) found that `Module.wgHeld` holds the client
while active server AI can continue. The [native host follow-up](https://github.com/its-everdred/open-game-maker/issues/3280)
tracks the gaps between that research, the synthetic checks and real OGM play.

| Shared check | Result and follow-up |
| --- | --- |
| `boot.transport-hold` | The fixture simulates host readiness and the startup hold. Verify them in an OGM frame in #3280. |
| `boot.after-render`, `teardown.releases` | Pass with a synthetic client, worker and first-frame marker. Verify a displayed map after the worker handshake and clean frame and worker teardown in #3280. |
| `input.once`, `pause.owned` | Skipped. Verify hosted input, neutral controls and the single native pause in #3280. |
| `pause.frozen`, `audio.settings` | Skipped. Verify that the client, server AI and SDL audio stop during pause and resume without catch-up in #3280. |
| `boot.restore-first`, `save.round-trip` | Skipped. Verify a reliable native checkpoint, restore through `--file` and transfer over the OGM binary bridge from #1386 in #3280. |
| `stage.reject-before-output` | Skipped. The pinned standalone recipe governs staging today. Track V1 staging conformance in #3280. |

The experimental entry uses a caller-supplied port. #3280 covers connecting the shared `bootExternalGame` path after
verifying the native input, pause and save boundaries.

## Pinned port and build inputs

The shim targets the `wasmgame/freeciv.diff` in `wasmga-me/freeciv-wasm` at
`a71651063b3df0e9df0faaa3c6c1b28e3c1a6b46`, against Freeciv `R3_2_6` at
`2c4304c742aa81f1d73a5d604ed83237d57804a1`. The standalone fork pins and builds the port and stages the classic
`freeciv-sdl2.js` loader, its WASM, `server-worker.js`, the server loader and WASM, and reviewed game data at relative
paths within the game artifact. Verify the corresponding source and licence notices for the exact distribution,
including the data, fonts and audio. Confirm the menu music's provenance before distributing it or omit the track.

## Mount the client in a disposable frame

Run this code inside the game frame after preparing its canvas, build-controlled data, optional prior save and host
callbacks. Attach the canvas to the game document before mounting. The launcher sets its ID to `canvas` for SDL sizing
and input. Keep that ID reserved for the game canvas. Use one classic Emscripten client per frame and serve the loader
from the game's build. The direct worker constructor below is for a published frame or an equivalent same-origin local
frame.

```ts
import { mountFreecivClient } from '@gm/sdk/shim-freeciv';

const session = mountFreecivClient({
  canvas,
  clientScriptUrl: './freeciv-sdl2.js',
  files,
  restore,
  createWorker: () => new Worker(new URL('./server-worker.js', location.href)),
  maxFilesBytes,
  maxSaveBytes,
  onSave,
  onError,
});

await session.started;
session.resize(width, height);
```

Draft, preview and live-build frames have an opaque origin. Their `createWorker` callback needs a build-controlled
blob-worker entry. Patch or wrap the pinned worker to resolve its server files against the staged asset base because
its default URL resolution uses the worker's own location. Verify the bootstrap and its server JS and WASM loads
under the actual host CSP.
See the [worker runtime research](../research/2026-12-10-external-games-wasm-runtime-family.md#4-workers-in-ogms-frames).

Supply `files` as trusted decompressed bytes keyed by absolute virtual paths under `/data/` or `/wg/`. Reserve
`/wg/resume.sav.gz` for `restore`, which accepts opaque save bytes. The shim copies those bytes into both the client
and server file systems and uses the fixed path in the client's `--file` argument. The file budget covers hydrated
bytes. Archive verification and expansion belong to the standalone build or its data loader.

`started` resolves after the initial `callMain` succeeds. When restoring, it also waits for the first socket handoff to
the local server worker. It rejects on startup failure or timeout. Verify the first rendered frame and the restored
game state separately. The port can fall back to a new game when a save cannot be loaded. `resize` supplies the port's passive
`wgSize` hook. `onError` also receives worker errors. A hidden viewport with a zero dimension leaves the previous size
in place. `onSave` supplies a stream of bounded save bytes, including autosaves. After the first server socket handoff,
`session.requestSnapshot()` can ask the active worker to capture state. It returns `false` before that handoff or when
the worker has stopped. The protocol has no signal that correlates a save with that request.

Call `session.dispose()` and remove the iframe when leaving the game or after a startup failure. The optional
`onExit` callback is best effort. Use `session.serverExited()` to detect when the port has stopped a previously
started server during its own disconnect handling. Create a new frame for a clean restart or for loading a different
save. Frame removal releases the client loop, while session disposal stops the local server and releases the bridge.
Host pause, audio, controls and durable save persistence require further integration. The port's `Module.wgHeld`
holds the client loop while an active server AI turn can continue.

## Use the worker bridge directly

The game frame creates a build-controlled `server-worker.js` in the context required by the real OGM CSP. Before
loading the client script, install `bridge.hooks` on the client Emscripten `Module`. `files()` supplies fresh,
trusted, unpacked files for each worker start; the bridge copies and transfers them within `maxFilesBytes`, so a worker
cannot detach the caller's buffers. The caller owns client-side hydration and the port's `--file` restore wiring. Do
not expose this as an arbitrary archive upload or treat the byte limit as an archive-expansion limit.

The bridge waits for the worker's `listening` message before connecting a matching port with a `MessageChannel`.
`wgStopServer` terminates the worker and closes client-side ports; `dispose()` also prevents another start. A host must
dispose the bridge when its frame closes or startup fails, including timeouts. It must handle worker errors and must
not assume this helper detects a missing first frame or an unresponsive worker. Worker errors retain their original
diagnostics as `Error.cause`; sanitize those details before sending them to telemetry, since URLs can contain private grants.
After a worker is installed, this bridge refuses every later server start, including after exit, stop or failure. The
host must discard and recreate the whole client frame for another game: the pinned client can report a lost connection
on a later frame, and that unscoped cleanup could otherwise terminate a replacement server. A startup rejected before
worker installation may be retried.
The pinned worker does not report when it stops listening, so its last listening notification is not a guarantee
that a later connection will be accepted.
On normal worker exit the bridge lets existing ports drain through their close sentinel for up to one second before
forcing them closed; unusually delayed packets may be lost at the deadline. Failure, explicit stop and disposal close
them immediately. The deferred `onExit` callback is skipped if the bridge is stopped, disposed, or restarted before it
runs. The Freeciv client itself can call `wgStopServer` during disconnect, so a host must also check `wgServerExited()`
after starting and must not rely on `onExit` as its only signal to recreate the frame. The bridge ignores worker `log`
messages; a host that needs them can attach a separate worker
message listener in `createWorker` and sanitize the text before recording it.

`onSave` receives a copy of a nonempty save up to `maxSaveBytes`. A snapshot request sends the port's `snapshot`
message, but its `snapshotted` acknowledgement can arrive without any save when no game is running. A `saved` callback
can arrive before or after the acknowledgement; only `saved` carries bytes. This bridge does not bind those bytes to an OGM account, persist them, guarantee the
latest turn was saved, or implement restore. Use a validated save contract and avoid presenting stale bytes as a
successful checkpoint.

The SDK suite exercises a synthetic worker protocol peer. To check the bridge against the pinned upstream worker and
client socket glue without launching a game, provide that revision's unmodified `wasmgame/freeciv.diff` and run:

```sh
pnpm --filter @gm/sdk exec tsx scripts/verify-freeciv-port.mts <path-to-freeciv.diff>
```

The probe verifies the patch hash before evaluating the upstream worker glue with a fake engine. Real WASM and browser
behavior are covered by the host checks below.

## Verification before support

These checks require an approved game host and an editable standalone fork.

- Build from the pinned source in a clean checkout, stage the reviewed data and verify the corresponding source and
  licence notices for the exact artifact. Verify the menu music's provenance or its exclusion. Run the standalone
  import, source edit, draft preview, publish and rollback flow, then reuse the recipe on a second clean instance.
- Start a solo session in the actual OGM draft and published frames under their real CSP. Record the first rendered
  frame, play meaningful turns, resize the viewport in both orientations on advertised devices, and verify the game
  stays visible and usable. Leave the game, confirm the worker and audio stop, and start again in a new frame.
- Capture a save after playing turns, close the frame, restore the saved bytes into a new frame, and verify the same
  civilization, map and turn before playing on. Exercise corrupt and oversized saves, an interrupted snapshot and
  account isolation.
- Verify keyboard and pointer input, the advertised controller and device combinations, audio unlock and mute,
  background and resume, and that host pause stops game audio and an active AI turn.

Retain the real-game evidence before adding a supported catalog entry.
