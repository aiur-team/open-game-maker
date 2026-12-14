# iPhone Safari (WebKit) constraints

Every browser on iPhone is WebKit, so these hold for Chrome on iPhone too. Field numbers, not Apple guarantees: treat
them as ceilings to stay well under.

## Frame rate

| Situation | `requestAnimationFrame` rate |
|---|---|
| default, including 120 Hz ProMotion screens | 60 Hz |
| Low Power Mode | 30 Hz (not detectable from the page) |
| cross-origin iframe before the first tap | 30 Hz |
| hidden tab, locked phone | paused |

The SDK's fixed step keeps the game the same at any of these; the governor treats a gap over 1 s as a pause, not a
slow frame. Never raise game speed to "make up" for 30 Hz.

## Memory

- **GPU memory is what kills tabs.** A PNG, JPEG or WebP decodes to RGBA8 on the GPU: `w x h x 4 x 1.33` with mips,
  about 22 MB per 2048 x 2048 texture, 5.6 MB at 1024 and 1.4 MB at 512. WebP shrinks the download, not GPU memory.
  KTX2 (`gm build assets --ktx2`) cuts GPU memory 4–8x for big photographic or PBR textures; keep PNG with nearest
  filtering for pixel art and colormap textures (block compression smears swatches).
- **Per-tab ceiling:** field reports put it around 500 MB on a 4 GB iPhone, less on older phones; past it the page is
  killed and reloaded, sometimes in a loop. Keep the `mobile` tier's `textureBytes` budget (`gm perf`) and dispose
  scene textures when a scene ends.
- **Canvases:** each canvas holds `w x h x 4` bytes until garbage collection. Older iOS capped total canvas memory
  (224–384 MB) and then `getContext` returned null. Never create a canvas per frame or per effect; when done with an
  offscreen canvas set `width = height = 1` to free it at once. Bake text and effect frames into atlases at load.
- **Device pixel ratio 3:** a full-screen buffer at DPR 3 is 9x the pixels of DPR 1. Cap the render scale per tier
  (SKILL.md tier table); post passes and blur run at half resolution on `low` (gm-hd2d does).

## Context loss

WebKit can drop a WebGL context under memory pressure or when the app goes to the background. Listen for
`webglcontextlost` (call `preventDefault()`), stop the loop, and on `webglcontextrestored` re-upload textures and
rebuild GPU objects, or show the host's error state; never leave a black canvas with a running loop.

## Loading and decoding

- Decode images off the main thread where you can (`createImageBitmap`, Safari 15+), and audio during loading.
- First use still costs a GPU upload or shader compile on the frame it happens: warm everything on the title screen
  ([loop-pool-warmup.md](loop-pool-warmup.md)).
- Video: H.264 MP4 with `playsinline muted` autoplays; anything else needs a tap.

## Testing without the phone

- `gm perf --frames --browser webkit` and `gm qa health-check --device iphone` run Playwright's WebKit on Linux: same
  engine, no iPhone GPU, no thermal throttling, no memory killer. They catch WebKit-only errors and relative
  regressions, not phone frame rates.
- A memory or context-loss problem only shows on a real device. List "real iPhone" as unchecked in every report until
  the creator has played the build.

## Sources

- WebKit bug 168837 (30 fps rAF in Low Power Mode) and 215745: https://bugs.webkit.org/show_bug.cgi?id=215745
- WebKit bug 173434 (no 120 Hz rAF): https://bugs.webkit.org/show_bug.cgi?id=173434
- rAF throttling in iOS and cross-origin iframes: https://motion.dev/magazine/when-browsers-throttle-requestanimationframe
- Canvas memory limit and the 1x1 release trick (WebKit bug 195325): https://pqina.nl/blog/total-canvas-memory-use-exceeds-the-maximum-limit/
- iOS tab memory reports: https://developer.apple.com/forums/thread/741624
- OGM research with measurements: `docs/research/v0.5/C4-mobile-asset-pipeline.md` (texture memory, KTX2, compile
  before first frame).
