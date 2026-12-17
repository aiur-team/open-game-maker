# LV3 — Revive the Emscripten shim: research

## Outcome

The SDK provides the existing Emscripten native-bridge family from
[#2767](https://github.com/its-everdred/open-game-maker/pull/2767), integrated with current host contracts. Games can
stage a pinned factory and sidecars, connect the SDK lifecycle, and report terminal failures through the existing host
error path. This ticket does not add a LÖVE profile or establish that the native fixture has been compiled or run.

## Design

The pickup baseline was `origin/main` at `3faa1fed0272a9793e5128ac9b2c69c1ec6497a3`. At that commit the SDK had
`shim-core` and several other shim families, but no `packages/sdk/src/shim-emscripten` directory. The source to revive
is the closed, unmerged #2767 head `aiur/2703-cloud` at `5de3461e365a4ea991e9d483bea1c52474cf3569`. A merge-tree
check against the pickup baseline found conflicts in `packages/sdk/src/core/runtime.ts` and
`packages/sdk/src/external/boot.ts`.

Keep main's `core/runtime.ts`: it already accepts host `error` messages. Restore the adapter's optional
`ExternalGameContext.fail` hook and connect it to `ExternalSession.reportFailure`; the latter sends `runtime_failed`
and disposes the session. The Emscripten adapter must route terminal failures to this handler even if startup has
settled but no frame has been presented. A rejected startup also reaches the handler; disposal prevents duplicate
reports. `ShimHostV1.reportError` uses `runtime_failed`, with bounded messages, for callers that use the shim host
directly. This avoids introducing separate `shim-startup` and `shim-runtime` host codes.

The native profile remains the existing SDL3 bridge. The runtime uses the existing external save transport for MEMFS
restore before native main and checkpoint notifications. Reuse is preferable to a second transport or shim family.
The adapter snapshots validated MEMFS bytes at a completed checkpoint and holds any startup notification until the
external session can capture it; a failed snapshot reports `save_unavailable` without stopping the game. The configured
manifest declares the Emscripten preflight and supplies the action inventory used by the hosted adapter.
The source-size gate applies to the recovered files; preserve behavior while bringing long functions within the gate,
without increasing allowances.

## Prior art

The earlier [LV3 ticket plan](https://github.com/its-everdred/open-game-maker/blob/claude/love-runtime-spike/docs/research/2026-12-15-love-runtime/tickets/LV3.md)
identifies #2767 and the two host-contract conflicts. Its
[shim-layer grounding](https://github.com/its-everdred/open-game-maker/blob/claude/love-runtime-spike/docs/research/2026-12-15-love-runtime/grounding/shim-layer.md)
records the synthetic browser coverage and the outstanding native proof.

The general browser-WASM recipe on main pins Emscripten **5.0.4** in
`packages/sdk/scripts/build-browser-wasm.mjs`. The earlier branch's reference example instead named Emscripten
**7.0.5** and SDL **3.4.2**. These are not interchangeable descriptions of a built-in port: Emscripten's
[5.0.5 changelog](https://github.com/emscripten-core/emscripten/blob/5.0.5/ChangeLog.md#L17-L25) records the SDL3
port update from **3.2.30 to 3.4.2** after 5.0.4. The native CMake profile selects the built-in port with
`-sUSE_SDL=3`. The recipe pin therefore does not by itself establish a working native fixture or prove SDL 3.4.2 is
bundled with 5.0.4. No compiler, port, or native fixture was downloaded or built in this research step.

## Interfaces

- Consumes `ShimHostV1`, SDK `Runtime.send`, `ExternalGameContext`, and the external storage contract in
  `packages/sdk/src/shim-core/` and `packages/sdk/src/external/`.
- Provides `@gm/sdk/shim-emscripten` for browser lifecycle and
  `@gm/sdk/shim-emscripten/stage` for Node-side staging; later family work can extend these entry points.
- Consumes locally staged `.mjs`, `.wasm`, and optional `.data` files with source revision and SHA-256 pins.

## Implementation units

1. Restore `packages/sdk/src/shim-emscripten/`, its SDK exports and build entries, and
   `docs/reference/shim-emscripten.md` from #2767. Keep current main's runtime sender.
2. Wire failure reporting in `packages/sdk/src/external/boot.ts`, `packages/sdk/src/external/boot-session.ts`, and
   `packages/sdk/src/shim-core/{contract,host}.ts`. Done when startup and post-frame failures reach the host as
   `runtime_failed` once, and terminal faults dispose the session.
3. Retain the synthetic fixtures and conformance test under `packages/gm-verify/fixtures/shims/emscripten/` and
   `packages/gm-verify/test/shim-emscripten.browser.test.ts`. Keep SDK and browser sources within the existing
   source-size limits.
4. Align example compatibility metadata with the actual compiler and port version it describes; do not treat an
   example string as evidence that an SDL3 toolchain has been built.

## Test scenarios

| Scenario | Input | Expected |
| --- | --- | --- |
| Factory failure | Factory rejects before the first frame | One `runtime_failed` host error; no ready frame |
| Abort during factory | Factory signals a terminal abort before its promise settles | One `runtime_failed` host error; session disposes |
| Abort before first frame | Factory and main finish, then the native engine aborts before presenting | One `runtime_failed` host error; session disposes |
| Post-frame abort | Factory presents a frame, then reports a native abort | One `runtime_failed` host error; external session and native module dispose |
| Direct shim host failure | Report startup and runtime failures before disposal | Both use `runtime_failed`; reports after disposal are ignored |
| Lifecycle | Pause, resume, input, viewport and audio changes | Existing shim runtime tests keep their previous assertions |
| Save round trip | Restored bytes before main, then a checkpoint and capture | Main sees restored bytes; a fresh session receives the captured bytes |
| Checkpoint integrity | Native main checkpoints before startup completes, or a later write is incomplete | Save the completed checkpoint bytes, never the stale restore or partial write |
| Staging | Wrong revision, digest, path, or invalid WASM | Stage rejects the input rather than exposing it as a valid artifact |
| Opaque browser frame | Local synthetic factory and WASM counter | Eight shim conformance scenarios pass without external requests |

## Data and assets

The browser conformance fixture uses a synthetic JavaScript factory and an in-test WASM counter, not compiled SDL3.
The C fixture and bridge sources live under `packages/sdk/src/shim-emscripten/fixture/` and `native/`; the reference
explains the additional native proof. No game assets or downloaded binaries are required for this ticket's synthetic
checks.

## Evidence to produce

Run the SDK shim, external-session, and shim-host tests; run the local Chromium
`packages/gm-verify/test/shim-emscripten.browser.test.ts` conformance suite; and retain coverage for jsloop, mgba,
luanti, and freeciv. Run the repository's lint, typecheck, build, and source-size gates. Record the tested revision,
commands, and outcomes in the PR; do not infer native SDL behavior from the synthetic test.

## Risks

- **Compiler/port version mismatch:** an example claiming SDL 3.4.2 with Emscripten 5.0.4's built-in port is
  misleading. Use the version actually built and record the compiler and port pins in native proof.
- **Native behavior remains unverified:** the synthetic test cannot establish native rendering, input, SDL/OpenAL
  audio, pause behavior, or a signed-in host save round trip. Those remain separate proof gates in
  `docs/reference/shim-emscripten.md`.
- **Lifecycle regression during size refactoring:** the recovered runtime has asynchronous startup and disposal
  paths. Run its existing tests and the opaque browser conformance scenarios after restructuring it.

## Open questions

| Question | Recommended default | What changes if answered differently |
| --- | --- | --- |
| Which compiler and SDL3 pair will pass the native fixture and host checks? | Record actual pins and leave native compatibility unverified until that separate proof runs. | Update native build instructions and compatibility metadata only after matching evidence exists. |
| Does the native fixture pass the real draft CSP, host save backend, and device audio checks? | Keep these as outstanding proof gates. | Publish the measured native results and any required implementation fixes. |
