# Image distortion

This is the one home of the no-stretch rule (preference `image-distortion`, core #837: "ensure and enforce that agents
never stretch images and instead re-generate new ones as needed"). Other skills link here instead of restating it.

Never scale an image non-uniformly. Use a 9-slice (`border-image` with the art's slice insets) or separate corners,
edges, and centre for frames, buttons, and panels that must fit multiple sizes. For a new shape, generate a new asset
at the slot's exact aspect ratio, state its pixel size in the image-generation prompt, save it under its own name,
and record it as AI-generated in its metadata (never as a visible badge in app screens: preference `ai-asset-markers`).
Do not force an existing image into the new slot. Include the distortion gate's output in the verify checklist.

## Which fix

| The art is | Fix |
|---|---|
| A frame, panel, button or bar with plain edges | 9-slice. CSS: `border-image: url(panel.png) 12 fill / 12px / 0 round`; Phaser: `this.add.nineslice(x, y, key, frame, w, h, left, right, top, bottom)`; three.js or canvas: draw the nine pieces yourself (corners at 1:1, edges tiled, centre tiled or flat colour) |
| A bar or strip that grows one way | 3-slice along that axis (two caps at 1:1, middle tiled) |
| A pattern or texture | tile it (`background-repeat: round`, a repeating texture) |
| A picture (logo, portrait, title art, background) | keep its ratio: `object-fit: contain` or `cover` with a safe area; if neither reads, make a new image at the slot's ratio (aspect sets: gm-image-mock) |
| Pixel art | scale by whole numbers only (2x, 3x) with `image-rendering: pixelated` or nearest filtering; pad the slot, never scale by 1.5 |

Slice insets come from the art: measure the corner ornament in source pixels and keep the centre free of detail that
would smear. Test the smallest and largest sizes the slot takes at every review viewport.

## Instrumenting canvas UI

For canvas or WebGL UI sprites, use the draft-only `@gm/sdk/debug` image-draw helpers: call `beginImageDraws()` at the
start of each UI frame and `reportImageDraw({ id, file, source: { width, height }, drawn: { width, height } })` for
each visible sprite. Draw dimensions are CSS pixels. The capture reads `window.__gm.imageDraws()`; world textures do
not need reports. Call `beginImageDraws()` even on frames with no UI sprites so the gate can distinguish an empty frame
from missing instrumentation. For WebGL UI, use a separate canvas with a unique DOM id, include that id as `canvasId`
in each report, and draw sprites as quads; mark world-only canvases with
`data-gm-world-canvas="true"`. Keep this instrumentation out of published builds. Report each 9-slice piece as its own
draw, and tile edge pieces rather than stretching them, so every reported piece keeps its ratio.

## Verify

`gm look shell --dist dist --out <dir>` writes `image-distortion.json` and fails on any image drawn more than 2% off its
natural ratio, at every review viewport; `gm check` runs the same gate on a fresh build. Fix every
reported element before posting; quote the gate's output (element, file, natural and drawn ratio) in the workpad.
