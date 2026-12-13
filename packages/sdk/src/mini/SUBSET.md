# Mini API subset

The Mini profile uses one host-provided canvas and the Canvas2D subset in the
[Portable Game Standard §4.7](../../../../docs/plans/2026-12-11-handheld-export/portable-game-standard.md#47-rendering-ui-and-audio).
Use the SDK for input, saves and audio. The table below covers the rendering and frame APIs available to the game.
[subset.json](subset.json) lists their names and the unsupported API error format for native bindings.

| Surface | Supported access | Behavior |
| --- | --- | --- |
| Canvas | `width`, `height`, `getContext('2d')` | The host fixes the dimensions for the lifetime of the canvas. |
| Image drawing | `drawImage(image, dx, dy)`, `drawImage(image, dx, dy, dw, dh)`, `drawImage(image, sx, sy, sw, sh, dx, dy, dw, dh)` | Use a bitmap from the SDK. All coordinates and dimensions are integers. Explicit destination sizes must be nonzero integer multiples of the source size. Negative dimensions extend the rectangle in the opposite direction with the original pixel orientation. |
| Rectangles | `fillRect(x, y, w, h)`, `clearRect(x, y, w, h)` | Use integer coordinates and dimensions. Clearing reveals the host's backing color on the native Player. |
| Drawing state | `save()`, `restore()` | Save and restore the transform, alpha, fill color and text state together. Saving beyond 32 levels throws a `RangeError`. Restoring an empty stack has no effect. |
| Color | `fillStyle` | Solid `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb(r,g,b)` or `rgba(r,g,b,a)`. The default is black. |
| Alpha | `globalAlpha` | Defaults to `1`. Use a number from `0` to `1`. Assignments outside that range have no effect. |
| Compositing | `globalCompositeOperation` | Fixed at `'source-over'`. |
| Transform | `translate(x, y)`, `scale(x, y)` | Both arguments must be integers. Negative scale mirrors the drawing coordinates. |
| Sampling | `imageSmoothingEnabled` | Fixed at `false`. |
| Text | `fillText(text, x, y)`, `font`, `textAlign`, `textBaseline` | See bitmap font rules below. |
| Frame timing | `requestAnimationFrame(callback)`, `cancelAnimationFrame(id)`, `performance.now()` | Use the host frame clock in milliseconds. |
| SDK images | `loadImage(path)` | Reads a bundle-relative PNG into a bitmap without applying PNG color profiles or EXIF orientation. Pass a FAT-safe file path with `/` separators and literal file names. The Mini asset tier caps each edge at 512 px. |
| Bitmap | `width`, `height`, `close()` | Use the dimensions for sprite rectangles. Close a bitmap when its pixels are no longer needed. |
| SDK fonts | `registerBitmapFont(definition, atlas)` | Registers a bitmap font for this canvas. |

## Bitmap fonts

Pass a transparent PNG atlas with white glyphs and its definition to `registerBitmapFont`. The definition takes this form.

```json
{
  "family": "ogm-pixel-8",
  "size": 8,
  "lineHeight": 10,
  "ascent": 7,
  "atlas": "ui/font.png",
  "glyphs": { "A": [0, 0, 5, 7, 0, 0, 6] }
}
```

Glyph tuples store `[x, y, width, height, xOffset, yOffset, advance]` in atlas pixels. Offsets are measured from the pen at the top of the line. Select a registered family with `ctx.font = '8px ogm-pixel-8'`. The first registration selects the default font. Choose its base size or a positive integer multiple. The renderer tints glyph alpha with the current `fillStyle` and applies `globalAlpha`.
Keep the registered atlas open while the font is in use.

`fillText` takes integer coordinates and draws a single line. `textAlign` accepts `left`, `center`, `right` and `start` (the default, equivalent to `left`). `textBaseline` accepts `top`, `middle` and `alphabetic` (the default). Center and middle offsets round down. Missing glyphs use `?` when present and otherwise advance by half the font's base size, rounded down. Supply separate calls for separate lines.

## Browser verification

The browser host calls `installMiniRealm(hostCanvas, { bundleUrl })` from [`@gm/sdk/mini`](shim.ts) in a fresh game frame before loading the Mini entry. It passes the returned `canvas`, `loadImage` and `registerBitmapFont` to the game. `bundleUrl` is the same-origin bundle directory with a trailing slash and defaults to the directory containing the page. Give the host a fresh canvas with its size already set.

For a sandboxed frame with an opaque origin, the shim checks `bundleUrl` against the origin of the document URL. Serve bundle PNGs with CORS enabled for the frame. The shim reads those PNGs without credentials and blocks redirects.

Drawing APIs outside the table throw a `TypeError` that names the API, including `ctx.filter`, shadows, paths, gradients, readback and arbitrary transforms. The game frame also rejects DOM operations such as `document.createElement`, CSS, WebGL, WebAssembly and direct network APIs. The browser shim diagnoses compatibility for game bundles during verification. The browser frame policy controls isolation.

### SDK bridge

The host bridge uses window events, timers, messaging, `location`, and the lifecycle reads `document.referrer`, `document.hidden`, `document.visibilityState`, `document.addEventListener`, `document.removeEventListener` and `performance.timeOrigin`. The Mini prelude exposes `document.pointerLockElement` as `null` and `matchMedia('(prefers-reduced-motion: reduce)').matches` as `false`. It returns an empty list from `navigator.getGamepads()`. The host reads controller input and sends it through the SDK. See [HX-11's realm prelude](../../../../docs/plans/2026-12-11-handheld-export/tickets/HX-11.md#realm-prelude-jshostrealmts) for the bridge contract.

Set `tier: 'mini'` in the host's SDK greeting. Capture of browser DOM and manual-save thumbnails belongs to the host.
