# Shim conformance

Import `registerShimConformance` from `@ogm/gm-verify/shims/conformance` and pass Vitest's `test` plus your
`ShimConformanceFixture`. Use a fresh session per scenario. The harness opens and closes each session independently.

In `open()`, start the host and the adapter with the transport startup hold active. Attach test-only probes to the
actual transport messages, to your engine's advance, input, first-render, audio and teardown boundaries, and to your
adapter's save implementation. Return actions that enter through the same parent controls that the game uses. For example,
the browser tests expose a standard pad to the browser and let the host GamepadPoller produce the input frame. The V1
`ready()` signal follows a draw. The bridge's initial `ready` message opens the save restore window.

`advance(n)` gives the engine n fixed tick opportunities, including when it's paused. Observe game and audio progress
independently. Record a render when the engine has actually drawn, and record completion when the host receives it. A
registration includes any live callback, timer, input reader or listener the adapter owns. `dispose()` shuts down the
adapter and leaves its diagnostic channel available. `close()` shuts the rest of the fixture down.

Supply a `saved` sample for a save-capable adapter. It has known bytes, a format version and a named slot. Restore and
capture through the host, and reopen a fresh game with the same host-owned player and slot. Declare `stages: true` if the
adapter has a stage entry and provide a bad-pin probe that counts the staged files exposed. Save and stage checks are
reported as skipped when their corresponding capability is omitted. Test native-reader suppression with a pad connected
to the frame and count actions produced by native readers separately from host input.

The synthetic mGBA fixture exercises the pinned host input, playback, gain and SRAM gates plus the WebGL first-frame
observer. Its stage check uses an unsupported EmulatorJS pin. The independent engine uses a 2D canvas and a separate
input and save implementation. Neither fixture needs a ROM, native compiler or private data. Keep GBA START-after-resume
behavior in the mGBA suite. The browser suite reuses the GM Verify host shell and isolated loopback game origin. The
host-owned slot proof uses the shell origin's storage, and the synthetic audio proof measures tick and gain behavior.

The LÖVE example in `love/conformance/` stages original CC0 Lua source with the pinned LÖVE 11.5 preset. Its
[`shim-love.browser.test.ts`](../../test/shim-love.browser.test.ts) session observes the game's MEMFS counters and
the host bridge inside the sandboxed games-host frame. It exercises the same eight scenarios, including restore
before the first render, native-reader suppression, pause and audio settings. LÖVE adapter authors can use this
session as a reference for the `ogm-shim-kit` example shipped in standalone game repositories.

See [the V1 research conformance plan](https://github.com/its-everdred/open-game-maker/blob/56ab84f870daa9abc1d566bd1ce932b8fd03221a/docs/research/2629.md#conformance-package) and
[the native-reader findings](https://github.com/its-everdred/open-game-maker/blob/7dc2250e8828328f4acbb8da786d97ab5716abd2/docs/research/2026-12-10-external-games-integration-families.md#56-native-reader-suppression-as-a-conformance-check-1380).
