# Freeciv local-worker bridge (experimental)

`@gm/sdk/shim-freeciv` prepares the local worker transport for the Freeciv WASM port investigated in
[#1387](../research/2026-12-10-civ-viability-1387.md). It does not include or install a game, and Freeciv is not yet a
supported OGM game. Kevin's play impressions and the first-game choice are not recorded. The supported-games catalog
must remain empty until an integration has the required evidence.

## Pinned port and host responsibilities

The bridge targets the `wasmgame/freeciv.diff` in `wasmga-me/freeciv-wasm` at
`a71651063b3df0e9df0faaa3c6c1b28e3c1a6b46`, against Freeciv `R3_2_6` at
`2c4304c742aa81f1d73a5d604ed83237d57804a1`. It does not fetch, build or stage that source or its assets. A game fork
must pin and build the port, supply and verify its own data and corresponding source, retain all required notices,
and resolve the menu music's provenance before distributing it (or omit it). Review GPL compatibility for the actual
combined distribution. Do not ship a public build based on this helper alone.

The game frame creates a build-controlled `server-worker.js` in the context required by the real OGM CSP. Before
loading the client script, it installs `bridge.hooks` on the client Emscripten `Module`. `files()` supplies fresh,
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

The probe verifies the patch hash before evaluating its worker glue with a fake engine. It does not run WASM or prove
that the actual game works in a browser.

The port's `Module.wgHeld` holds the client frame loop; it does **not** stop an AI turn already running in the server
worker. This bridge does not implement host pause, audio, controls, resizing, game lifecycle, save persistence, or
first-frame detection. An overlay or client hold is not a true pause. Do not declare those capabilities until they
are implemented and verified against the running game.

## Verification before support

On an approved game host, build the exact source and data with reviewed licences, launch a standalone editable fork in
the actual OGM frame and CSP, and record the real first frame. Play meaningful turns and test input, audio, resize,
background/resume, worker termination, saves, restore and a second clean start. Verify that host pause also stops an
active AI turn and audio. Exercise corrupt and oversized saves, interrupted snapshots and account isolation. Test
desktop and the advertised device/control combinations. Run the import, edit, preview, publish and rollback flow, and
retain the evidence before adding a supported catalog entry. These are outstanding host checks, not results of the
synthetic unit tests.
