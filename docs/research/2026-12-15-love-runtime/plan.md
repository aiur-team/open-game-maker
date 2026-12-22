# Plan: one Emscripten family, a LÖVE preset, and the first LÖVE game

Inputs: [requirements](requirements.md), [prior art](prior-art/), [grounding](grounding/). Evidence at OGM main
`aeb5922e912c08945f32302f2c5f271c37aa46f1`, Open Games main `adaedaaf`, love.js `Davidobot/love.js@c4f04e1`
(2024-05-13, `src/compat`, LÖVE 11.5, MIT).

## 1. What already exists (reuse, do not rebuild)

| Need | Already on main | Source |
|---|---|---|
| Shim contract | `ShimAdapterV1`, `ShimRuntimeV1`, `ShimHostV1`, `ShimStageV1`, `createShimHostV1`, `withShimManifestDefaults`, `beginWasmStartup` (`packages/sdk/src/shim-core/`) | [shim-layer §1](grounding/shim-layer.md) |
| Bridge, startup hold, pause policy, checkpoints, host input for imported games | `bootExternalGame` (`packages/sdk/src/external/boot.ts`, `boot-session.ts`) | [shim-layer §2](grounding/shim-layer.md) |
| Cloud saves for a filesystem engine | `createExternalStorage({memfs:{root, files}})` + `attachMemfs(FS)` (`external/storage.ts`, `storage/memfs.ts`); binary transfer `ogm-imported-v1`, 8 MiB / 256 files (`contracts/src/imported-saves.ts`) | [host-contracts §1.3](grounding/host-contracts.md) |
| iPhone-mirrorable audio | `createImportedAudio` (`external/audio.ts`); master gain + suspend/resume over a game-owned `AudioContext` in `createJsLoopAudio` (`shim-jsloop/audio.ts`) | [host-contracts §3.2](grounding/host-contracts.md) |
| Synthetic keys from host actions | held/blocked edge logic in `createJsLoopInput` (`shim-jsloop/input.ts`) | [shim-layer §3](grounding/shim-layer.md) |
| Prebuilt Emscripten runtime handling | shim-mgba already does it for EmulatorJS: hash-pinned stage, `replaceOnce` glue patches (`shim-mgba/stage.ts:72`), IDBFS→MEMFS swap (`patchGameManager`), `observeFirstFrame` (`shim-mgba/first-frame.ts`), whole-pixel `fitViewport` (`shim-mgba/viewport.ts`) | code read |
| Emscripten family (TS lifecycle, config schema, stage, native SDL3 bridge, conformance wiring) | **Unmerged**: PR #2767, branch `aiur/2703-cloud` @ `5de3461e3`; 2 trivial conflicts with main | [shim-layer §4](grounding/shim-layer.md) |
| Conformance | `registerShimConformance` (`packages/gm-verify/src/shims/conformance.ts`), vendored to game repos as `ogm-shim-kit` | [shim-layer §5](grounding/shim-layer.md) |
| Standalone game repo | `renderStandaloneTemplate` (`packages/game-repo-template/src/repo.ts`), core pins (#2696), register (`gm games register`), rebind (#2721) | [shim-layer §6](grounding/shim-layer.md) |
| Standalone publish and QA | **Open**: #2698 (also blocks Loki's move) | [assets §3](grounding/assets.md) |

The duplication this plan removes: `shim-jsloop/boot.ts` and the branch's `shim-emscripten/external.ts` hand-write the
same V1→`bootExternalGame` glue; shim-mgba, jsloop and the branch each carry their own copy of first-frame, viewport,
glue-patch, key-edge and audio-context code. LÖVE would have been the fourth copy.

## 2. Architecture

```
L1 core (@gm/sdk)                                         L2 game repo (fork, ogm/ folder)
shim-core ── contract, host, stage, startup                ogm/gm.manifest.json   actions, controls, presentation
          ── web helpers (LV5): firstFrame, fitFrame,      ogm/love.config.ts      save files, key map, text input
             patchAnchors, keyEdges, audioContext          ogm/patches/*.patch     labelled upstream candidates
          ── adaptShimToExternal (LV4)                     ogm/source.json         game/** pinned by hash
external  ── bootExternalGame, storage(memfs), audio       ogm/tests/              conformance + journeys
shim-emscripten (LV3) ── native-bridge profile (SDL3, source builds)
                      ── prebuilt profile (LV6): classic glue, patches, pause handle, FS handle, memfs saves
          └── love preset (LV7): pin love.js 11.5, glue patches, game.love, Lua boot layer
shim-mgba ── uses LV5 helpers now; becomes a prebuilt-profile preset in #2699 (OQ-2)
```

- **One Emscripten family, two profiles.** The native-bridge profile (from #2767) serves games we compile. The
  prebuilt profile serves runtimes shipped as built glue + wasm (love.js now; EmulatorJS/mGBA via #2699). Both expose
  the same `ShimAdapterV1` and use the same `adaptShimToExternal` glue. Reason: REQ-3/REQ-4, and the two profiles share
  config, stage and lifecycle code. Alternative rejected: a separate `shim-love` package (duplicates the family).
- **Patch at stage time, never at runtime.** The love.js glue is patched once with exact anchors (the shim-mgba
  rule: a missing anchor fails the stage). Patches: expose `FS`; drop the IDBFS mount and the `beforeunload` sync;
  neutralise `emscripten_run_script`'s `eval` (REQ-12); remove the version-mismatch `alert`. Reason: the probe found
  saves never persist without `beforeunload`, `FS` is not exported, and `eval` is present
  ([lovejs §3](prior-art/lovejs.md); probe in the private tracking issue).
- **A generic Lua boot layer.** The preset stages its own `conf.lua`/`main.lua` that load the game's renamed
  `conf.lua`/`main.lua` from the packaged `.love` (the game folder is not edited). The layer guards LÖVE calls that
  throw native exceptions love.js cannot catch (missing-file `read`, degenerate `love.math.triangulate`), stubs
  `love.thread` when the build has no threads, forwards host pause/resume to `love.focus`, calls `love.quit` on
  dispose, routes `love.system.openURL` and `love.keyboard.setTextInput` to the host. Reason: the unmodified game died
  in under a second on these exact calls; the same guards help every LÖVE game.
- **Saves.** The preset maps `conf.lua`'s `t.identity` to `/home/web_user/love/<identity>` and hands it to
  `createExternalStorage({memfs})`. Checkpoints come from write detection (wrap `FS.write`/`FS.close` on declared
  files, debounced) plus the host's existing pause/hidden/interval reasons. Restore happens in `preRun`, before
  `love.load` reads. No new save transport.
- **Input.** Host actions become synthetic DOM key events on a private element (shared key-edge helper, LV5), with
  physical pads masked and Safari's keypad-code arrows normalised. The game's own on-screen stick is hidden by an
  adapter hook; its tap UI, pinch and drag stay (`docs/reference/external-game-adapter.md`).
- **Repo model.** The fork registers as a root game (`gm games register --folder .`, already supported) and tools read the OGM files from `ogm/` (LV10). Folder registration was rejected: register/rebind accept only `games/<slug>` or `.`, the boundary assigns a PR to a game by folder, and lock paths cannot use `..`.
- **One boot path.** Every packaged shim and the standalone template boot through `bootExternalGame` (LV4); the template's separate `createShimHostV1`-over-headless-`boot` path goes.
- **Frame loading.** The games-host frame loads classic scripts as blob URLs and patches only `fetch`, so the prebuilt profile maps every file through `locateFile` and writes payloads such as `game.love` into the FS in `preRun` (LV6).
- **Assets.** Per the narrowed rule (REQ-10: small game-owned assets may live in any game's repo; the asset library stays on the host), the game's files stay in its repo: `ogm/source.json` pins every file under `game/` by sha256, stage
  zips them into `game.love`, and `assets.lock.json` records them as `vendored` with licence and provenance
  (REQ-10). The love.js runtime (about 5 MB, identical for every LÖVE game) is a pinned core input, staged once.

## 3. Implementation units → tickets

Core (public, this repo): [LV1–LV10](build-order.md). Game repo (private): PM1a–PM6 ([public contract](tickets/PM.md)), filed in the fork's tracker and
listed by id in the build order. Each ticket file under [tickets/](tickets/) names files, reuse targets and acceptance.

## 4. Effort

Estimates are agent-days of implementation including tests and review fixes (not calendar days), at the
complexity scale in `build-order`. Uncertainty is ±40% until LV6's first-hour checks pass. An adversarial review raised the first draft from 24.5 to 31: the frame loader, native-input masking, audio capture, and the overlay registration model were missing.

| Group | Tickets | Agent-days |
|---|---|---|
| Asset rule (all games), overlay repo model | LV1, LV2, LV10 | 7.5 |
| Emscripten family revival, one boot path, shared helpers (Loki benefits) | LV3, LV4, LV5 | 4.5 |
| Prebuilt profile, LÖVE preset, fixture, text entry | LV6, LV7, LV8, LV9 | 11.5 |
| Game data, adapter, tests, private draft, upstream PR | PM1a–PM6 | 7.5 |
| **Total** |  | **31** |

Critical path: LV3 → LV4 → LV6 → LV7 → PM1b → PM2 → PM4 → PM5 = 16 agent-days, so about **3½ calendar weeks** with two or
three agents in parallel, **if #2698 lands in that window** (it is already queued at priority 1 for Loki). Not counted:
#2698 itself, and Kevin's device QA time.

## 5. Risks

| Risk | Early signal | Fallback |
|---|---|---|
| love.js main loop cannot be paused cleanly | LV6 first-hour check: `Module.pauseMainLoop` exists in the pinned glue (confirmed present) and freezes `love.update` | Gate inside the Lua `love.run` via the boot layer |
| Other LÖVE calls throw uncatchable native errors | Fixture and game journeys abort | Add a guard to the boot layer; long term the deferred source rebuild enables exception catching |
| iPhone memory (heap grew to about 120 MB) or boot time (6–8 s on software GL) | PM5 device run | Loading overlay (already in host); lower initial heap; profile `love.load` |
| iOS audio unlock needs a gesture inside the frame | PM5 device run | Host forwards the first tap into the frame (existing unlock path) |
| Safari sends arrow keys as keypad codes | LV6 tests on WebKit | Normalise in the key helper and the Lua layer |
| ODbL share-alike blocks a public release | OQ-1 | Stay private (REQ-14) |
| #2698 slips | Its tracker state | PM5 waits; everything else proceeds |

## 6. Deferred (not milestone 1)

Source rebuild of LÖVE 11.5 with OGM's Emscripten recipe (exceptions on, no eval, SDL2 native bridge); heavy-asset
fetch into the blob store at import; a CDN; manual save slots for imported games; edit mode for external adapters;
online rooms; the Source & updates page (#2958); live weather through a host fetch.
