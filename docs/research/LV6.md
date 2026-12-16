# LV6 — Prebuilt Emscripten runtime: research

## Outcome

A game using a pinned classic-script Emscripten factory boots through the games-host frame and the V1 external-game
lifecycle. Its declared payload and restored save are available before main, host actions reach its private input
target, pause controls the simulation and audio, and declared save changes are checkpointed. The existing native
bridge remains supported. The LÖVE preset and its engine-specific patches belong to LV7.

This note refreshes the [LV6 ticket](2026-12-15-love-runtime/tickets/LV6.md) and the
[original plan](2026-12-15-love-runtime/plan.md) against OGM main
`e38bb6e40dc6a14c920ea1d14ef2a278a40780f3`. The original plan describes an older checkout and is not evidence
that its proposed implementation has shipped.

## Design

- Keep the native-bridge profile and add a validated prebuilt profile to
  [`shim-emscripten`](../../packages/sdk/src/shim-emscripten/). The latter declares the glue, wasm, factory global,
  exact stage patches, pause handle, save root and payload files. Fail closed for undeclared runtime paths and
  ambiguous patch anchors.
- Hash and validate original inputs before patching. Apply patches in the private staging directory before publishing;
  a missing or duplicated anchor must leave no output directory. Report the **patched** output hash and verify that
  hash when staging the same configuration again. A source pin and a staged artifact have different bytes when patched.
- Load the classic factory within the selected build using the existing authenticated frame transport. Supply
  `locateFile` explicitly for admitted files; preload payload bytes and install them into MEMFS during `preRun`. The
  frame's CSP does not permit an arbitrary network fallback. Do not depend on `document.currentScript` or a
  file-packager XHR to determine where the game lives.
- Let the existing external session accept the host save before starting the factory. In `preRun`, attach the
  filesystem so its pending restore is applied before main; install save-write observers **after** that restore.
  Debounce changed declared saves and checkpoint on hidden/pagehide. Preserve the storage backend's validation,
  quota, rollback and save-transport behavior.
- Route the declared pause API to the running loop, release held input and suspend controlled audio. A pause during
  asynchronous boot must prevent main from starting; a disposed or failed factory must not start later. Resetting a
  game-specific timebase on resume is a separate hook to verify, not an automatic consequence of a scheduler resume.
- Reuse [`fitFrame`](../../packages/sdk/src/shim-core/web/fit.ts),
  [`createKeyInput`](../../packages/sdk/src/shim-core/web/keys.ts),
  [`createAudioContextController`](../../packages/sdk/src/shim-core/web/audio-context.ts), and
  [`observeFirstFrame`](../../packages/sdk/src/shim-core/web/first-frame.ts) where their contracts apply. Install
  interception before upstream code executes and restore it on failure and disposal. LV7 owns LÖVE-specific input,
  filesystem and audio patches.

## Prior art

The [LÖVE prior-art report](2026-12-15-love-runtime/prior-art/lovejs.md) identifies the pinned Davidobot compat
build's main-loop APIs, its IDBFS mount, and the need to expose its internal filesystem. The
[host-contracts report](2026-12-15-love-runtime/grounding/host-contracts.md) describes the imported-save and host
lifecycle constraints. The [shim-layer report](2026-12-15-love-runtime/grounding/shim-layer.md) identifies the common
V1 contract and shared external-game lifecycle. Their descriptions of files and PR status predate the merged LV3–LV5
work; current code is the authority for those details.

The pinned [`src/compat/love.js`](https://github.com/Davidobot/love.js/blob/c4f04e1/src/compat/love.js) was
inspected as source at `Davidobot/love.js@c4f04e1`, Git blob `3504dd62563cfcdce2bf66fa9117ca231d43dd0c`:

- It defines a classic global `Love` factory, and its `preRun` callbacks receive `Module`. It exports
  `pauseMainLoop`, `resumeMainLoop`, `addRunDependency` and `removeRunDependency`.
- It does **not** expose `Module.FS` or `Module.callMain` by default. The existing native profile's
  `noInitialRun` plus `callMain` contract therefore cannot be assumed for this factory. LV7 already calls for an FS
  export patch; either an additional declared `callMain` export patch or a tested `preRun` dependency gate is needed
  if startup must be held.
- Its `run()` executes `preRun` and then rechecks the run-dependency count; removing the last dependency invokes
  the waiting continuation. A dependency added by `preRun` can therefore hold this factory's main. If `setStatus` is
  supplied, `doRun()` is deferred by timers after that check, introducing another pause window to handle or avoid.
- `resumeMainLoop` re-establishes the Emscripten scheduler. That source inspection does not establish that a game's
  own elapsed-time calculation is reset, or that pausing freezes a real game's updates.

The upstream runtime and game assets were not downloaded or executed for this note. The latter two behaviors remain
pending real-runtime evidence.

Current [`frame-runtime.ts`](../../packages/host/src/frame-runtime.ts) installs both an XHR adapter and a dynamic
classic-script adapter. The ticket's statement that only `fetch` is patched is stale. Existing XHR support does not
remove the need for explicit admitted-file mapping, production-CSP testing or a pre-main payload restore.

## Interfaces

- **Consumes:** `ShimAdapterV1` and `ShimHostV1` from
  [`shim-core/contract.ts`](../../packages/sdk/src/shim-core/contract.ts); the external session and imported storage
  from [`external/boot.ts`](../../packages/sdk/src/external/boot.ts) and
  [`external/storage.ts`](../../packages/sdk/src/external/storage.ts); and the shared LV5 web helpers.
- **Provides:** a generic prebuilt profile and staging contract in `@gm/sdk/shim-emscripten` for LV7 and later
  prebuilt-runtime adapters. Engine-specific exported hooks and glue replacements remain declared by each preset.
- **Fixture boundary:** exercise [`startFrameRuntime`](../../packages/host/src/frame-runtime.ts) and the actual
  [`frameBootstrap`](../../services/games-host/src/frame-bootstrap.ts) policy, with synthetic assets and no external
  host requests. The existing Emscripten browser fixture covers a native-bridge module in an opaque frame; that alone
  does not prove the prebuilt runtime passes through the authenticated frame loader.

## Implementation units

1. **Profile and stage:** `packages/sdk/src/shim-emscripten/config.ts`, `stage.ts`, and their tests; validate admitted
   paths and pins, stage all files, patch glue atomically, and prove repeat staging and missing-anchor rejection.
2. **Prebuilt lifecycle:** `packages/sdk/src/shim-emscripten/runtime.ts`, `external.ts`, `index.ts`, and focused
   prebuilt runtime modules/tests; install payload and restore before main, control pause/input/audio, checkpoint
   declared saves, and release all resources on failure or disposal.
3. **Shared fit and input:** `packages/sdk/src/shim-emscripten/runtime.ts` and, if needed,
   `packages/sdk/src/shim-core/web/keys.ts` and tests; remove `fitCanvas` while preserving the native profile's
   viewport, backing-size and invalid-viewport behavior. Prove synthetic keyboard fields consumed by the target
   engine are populated, and physical events do not leak into the private target.
4. **Frame conformance:** `packages/gm-verify/test/shim-emscripten.browser.test.ts` or a separate prebuilt test and
   synthetic fixtures under `packages/gm-verify/fixtures/shims/`; run all eight shared conformance scenarios in the
   real frame runtime under the production CSP.
5. **Reference:** `docs/reference/shim-emscripten.md`; document the generic profile, required upstream exports and
   preset patch obligations without claiming LV7 or real-game verification.

## Test scenarios

| Scenario | Input | Expected |
|---|---|---|
| Factory and files | Classic factory, wasm and a declared payload in the authenticated frame | Payload bytes and restored save are readable before main; no undeclared network request or XHR is required |
| Startup hold | Pause while the factory or wasm is pending | Main stays stopped until resume; dispose prevents a late start |
| Write checkpoint | Write and close a declared save | A checkpoint contains the new bytes within one second |
| Save lifecycle | Pending changes followed by hidden/pagehide | The last completed save is checkpointed; restore is not reported as a new write |
| Atomic save | Write a temporary file, then rename it onto a declared save path | Capture the new declared file or explicitly reject/document that upstream write pattern |
| Pause and resume | Run, pause for two seconds, then resume | Ticks stop and audio is suspended while paused; a supported timebase does not jump on resume |
| Input | Host press/release, then physical keyboard and pad events | One synthetic edge per host transition, release on pause, and no native game input |
| Audio | Glue creates and connects an audio context before main | The controlled master receives output and honors mute, volume, pause and cleanup |
| Bad stage patch | Missing or duplicated anchor | Stage fails naming the patch before publishing any output |
| Repeated stage | Stage the same patched inputs twice | Byte-identical output inventory; changed inputs or mismatched outputs are rejected |
| Viewport | Portrait, landscape, high DPR and zero-size safe region | Existing native fit and resize behavior is preserved and one shared fit calculation remains |
| Failure and cleanup | Loader, payload, factory or checkpoint failure; late completion after disposal | Host receives the appropriate bounded failure and listeners, timers and intercepted globals are restored |

## Data and assets

The later LÖVE preset targets the upstream `src/compat/love.js` and `src/compat/love.wasm` at commit `c4f04e1` and
supplies the game's `.love` payload. LV6 can use a synthetic wasm counter, synthetic classic glue and synthetic payload
to exercise the generic interface; it need not vendor, download or publish the upstream runtime or game assets.

## Evidence to produce

Run the affected SDK stage, runtime, storage and shared-helper tests; the browser conformance fixture with the repo's
Chromium flags and production frame CSP; the source-size gate; and repository lint, typecheck, test and build gates
where safe. Record which tests actually ran and whether their fixture uses the real frame runtime. A synthetic pause
test is evidence for the generic profile, not for the pinned LÖVE game.

## Risks

- The existing native factory exports `callMain`; the pinned LÖVE factory does not. Assuming the two are identical
  would leave the real game unable to start. Verify the chosen gate against a factory with LÖVE's export shape.
- A write/close observer for only the final save pathname can miss a temporary-file-plus-rename save. The observer
  needs to handle the declared path's replacement/deletion or the preset must explicitly constrain that behavior.
- Registering an audio context with the shared controller creates a master gain; it does not by itself redirect an
  upstream source connected to `context.destination`. The constructor wrapper or a declared glue patch must route
  those connections through the master, and the test must observe actual connected output.
- The shared first-frame observer samples WebGL draws and reports once. Static or non-WebGL canvases, and subsequent
  `renderedFrame` notifications, require an explicit supported strategy rather than an invented ready event.
- `runtime.ts` was already 405 lines at the recorded base; keep additions within the repository's source-size limits
  without raising allowances. Cleanup must still cover pending factories and installed global hooks.

## Open questions

| Question | Recommended default | What changes if answered differently |
|---|---|---|
| Can the pinned LÖVE build pause updates for two seconds and reset its game delta on resume? | Remains pending until a later authorized real-runtime test; prove the generic hook with a synthetic fixture now. | A failed check requires an LV7 game-time hook or boot-layer fallback before claiming LÖVE support. |
| Which startup-hold seam is portable across prebuilt factories? | Require a verified preRun dependency gate or a declared export patch; reject a factory that lacks the selected seam. | Requiring `callMain` without a patch excludes the pinned factory; allowing automatic main without a hold races host pause and restore. |
| Do target saves use rename or unlink on declared files? | Support those operations when detecting declared save changes, and keep a focused atomic-save test. | Restricting detection to write/close requires an explicit preset constraint and leaves other save patterns unsupported. |
