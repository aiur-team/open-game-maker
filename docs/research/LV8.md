# LV8 — LÖVE conformance fixture: research

## Outcome

An original CC0 Lua fixture exercises the eight shared shim conformance cases through the pinned LÖVE preset in a
sandboxed browser frame. This refreshes [LV8](2026-12-15-love-runtime/tickets/LV8.md) against main
`767d69f603339baac860752c7a4b5552313b7121` on 2026-12-21. Kevin approved the parent pack on December 15 in
[#3101](https://github.com/its-everdred/open-game-maker/issues/3101).

## Design

- [#3186](https://github.com/its-everdred/open-game-maker/pull/3186) merged the generic Emscripten prebuilt profile.
  Its browser fixture uses the production frame CSP, asset broker and binary save transport. Reuse its host and
  `test/shim-frame-fixture.ts` from gm-verify.
- [#3196](https://github.com/its-everdred/open-game-maker/pull/3196) merged the pinned LÖVE preset on December 16.
  `shim-emscripten-love.browser.test.ts` already checks Lua guards, host keys and touches, native masking, focus
  and quit saves. It remains the home of those runtime regressions. LV8 adds registration with the shared kit,
  deterministic tick and audio checks, and WebKit evidence.
- [#3174](https://github.com/its-everdred/open-game-maker/pull/3174) supplies shared standalone and jsloop boot.
  [#3270](https://github.com/its-everdred/open-game-maker/pull/3270) uses the V1 conformance kit for mGBA. The shared
  contract and standalone `ogm-shim-kit` are already present and need no parallel kit.
- Stage the original game via `stageLove`, boot it with `bootLoveGame`, and inspect Lua-written counters through the
  actual `Module.FS`. A fixture-only frame scheduler gives the native loop a specified number of animation frame
  opportunities while transport and asset requests can complete. Keep the actual paused/resumed runtime, host
  input pipeline, first-frame observer, audio gain and disposal paths in use.
- Use a deliberately tiny generated image and tone. This follows the original-art acceptance and the active
  `game-owned-assets-in-repo` preference. The public fixture needs only the existing pinned runtime and original
  Lua code.

## Interfaces

- Consumes `registerShimConformance` and `ShimConformanceSession` from
  `packages/gm-verify/src/shims/conformance.ts`, `stageLove` in `packages/sdk/src/shim-emscripten/love/stage.ts`, and
  `bootLoveGame` in that directory's `runtime.ts`.
- Provides a reusable LÖVE example for `packages/game-repo-template/templates/standalone/tests/conformance.test.ts`
  and a core-runtime proof for the downstream game-specific conformance ticket (PM4).

## Implementation units

1. Create `packages/gm-verify/fixtures/shims/love/conformance/` with the original Lua fixture, runtime observation
   and frame control code. Stage it with pinned file digests and a declared save identity `ogm-fixture`.
2. Register the fixture in `packages/gm-verify/test/shim-love.browser.test.ts`. Supply a fresh session per case,
   startup save seeding, host bridge input and lifecycle actions, clock opportunities, observed audio settings and
   bad-pin staging. Observe readiness, load progress and completion on real transport messages.
3. Add the LÖVE example reference to the standalone template and the shim fixture README. Run the browser tests
   in both Chromium and WebKit and record the actual results.

## Test scenarios

| Shared kit case | Expected |
| --- | --- |
| `boot.after-render` | Startup hold permits transport readiness and load progress, restore before Lua reads, and one completion following the first real draw. |
| `input.once` | One host press and release, independent native checks, zero native edges, and neutral on blur. |
| `pause.owned` | Escape and Start each request one host pause, deliver neutral input and produce zero native pauses. |
| `pause.frozen` | Over 60 paused opportunities, game and audio counters freeze and gain is zero. One resumed opportunity advances each counter once. |
| `audio.settings` | Volume 0.25 reaches the runtime gain, mute and pause set gain to zero, and unmute/resume recover 0.25. |
| `save.round-trip` | Compatible startup bytes survive capture and fresh-frame restore. An incompatible format is rejected without changing the capture. |
| `stage.reject-before-output` | A bad pin rejects staging with zero exposed outputs. |
| `teardown.releases` | Live runtime registrations and held input are released on disposal. Counters stay frozen after disposal. |

## Data and assets

The MEMFS save root is `/home/web_user/love/ogm-fixture`, and `counters.txt` records live engine observations.
Keep the durable checkpoint separate from volatile observations to make the saved sample byte-stable. The fixture
source and all of its generated media are CC0. The existing runtime has its own licence and pins in
`docs/reference/shim-love.md`.

## Evidence to produce

Run the LÖVE browser conformance suite and the existing LÖVE and prebuilt browser tests using gm-verify's browser
Vitest config. Record all eight cases per browser, with any failures or unrun cases named. Playwright is already
the preferred QA tool in `skills/gm-core/references/external-resources.md` and the repository uses Chromium GPU flags
with the software GL fallback. Exercise trusted keyboard input and expose a simulated connected native pad to the
frame. A physical connected controller remains a manual hardware check when unavailable in the workspace.

## Risks

- The Emscripten loop's first scheduled callback and the host completion arrive asynchronously. A deterministic
  fixture must only step actual queued frame callbacks and keep observing after startup release.
- A pause or disposal can cancel a pending callback. Zero tick delta must be measured after offering further
  opportunities, and restoration of input and audio hooks must be observed rather than inferred from a close call.
- Lua key releases may be queued until the next event pump. Observe actual Lua key transitions and mapped input
  state when proving pause neutrality and teardown.
- Audio generated in Lua proves the native audio path is active, while the captured Web Audio master measures
  host gain. Headless browser evidence does not establish physical phone playback or gamepad hardware behavior.

## Open questions

| Question | Recommended default |
| --- | --- |
| Which runtime probes can stay in the fixture? | Capture the staged factory's exposed filesystem and frame scheduler in the fixture. Keep production instrumentation out of the public runtime API. |
| Is real controller hardware available? | Run all browser scenarios and record the physical gamepad repeat as a post-deploy check when needed. |
