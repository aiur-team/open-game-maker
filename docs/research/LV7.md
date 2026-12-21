# LV7 pickup: LÖVE preset implementation notes

Checked against OGM main `38b7aac60b25d75cad64a41eb0182522b7af7a31` on 2026-12-16. The prebuilt Emscripten profile
from #3186 supplies pinned staging, host saves, private keyboard delivery, gamepad masking, audio capture and the frame
asset transport. The LÖVE preset reuses these rather than duplicating the runtime lifecycle.

The pinned compat glue assumes `#canvas` even when the host provides a different canvas ID; a sandboxed-frame test
exposed this and the preset redirects the selector to `Module.canvas`. Its shipped `love.thread.newThread` is present
but does not provide the requested single-thread fallback, so the boot layer replaces it rather than only filling a
missing method. The host pointer contract originally exposed a single cursor and zoom, which cannot encode a twist;
the opt-in touch-contact extension preserves each contact through the existing ordered pointer input path and adds a
capability check for older hosts.

The core runtime is `Davidobot/love.js` commit `c4f04e185033a7c9fbefa9be3bec88c41a90421b` (compat build). Its exact
input hashes and all stage patches are recorded in the [reference](../reference/shim-love.md). The stage uses the
already-present `fflate` dependency at exact version `0.8.3` to write deterministic stored ZIP entries. No source
rebuild or upstream game asset is needed for the synthetic proof.

The test runs an original inline game under the games-host frame's production CSP and asset broker. It checks missing
reads and loads, degenerate and concave triangulation, stub threads and channels, private keys, gamepad masking, two
contacts, URL/text requests, pause, resume and quit. Touch keyboard presentation remains LV9; Chromium cannot establish
physical phone audio or hardware gamepad behavior.
