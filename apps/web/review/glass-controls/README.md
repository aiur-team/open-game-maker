# Glass rim review

`index.html` is the earlier control comparison. It loads the generated tokens and library CSS so its dark controls use
the same `component.rim` as the app. `rims.html` captures the actual `GlassButton`, ordinary and tinted `GlassPane`,
`GlassDialog`, and the `MenuPanel` / `PlayRoot` used by the pause menu. The cards and modal use the catalogue's actual
layouts; the pause panel includes its normal shade. It does not run a game.

The capture uses a 390 × 844 CSS-pixel viewport at device scale 2, with a dark or light **backdrop**. The app's
light theme is separate work (#2489); a light backdrop is not evidence that a light theme has been tested. The pause
panel also follows the corresponding `prefers-color-scheme`. Each capture includes eight CSS pixels around the
component where the viewport permits. The `-2x` image preserves the native two-device-pixel rendering; the 1x image is
downsampled from it. The script checks that each rim's background resolves to the shared token; the screenshots still
need visual inspection for the rim's visibility and geometry.

## Capture a before and after

From `apps/web`, build the workspace dependencies and serve the checkout on loopback in one terminal:

```sh
pnpm run build:deps
pnpm exec vite --host 127.0.0.1 --port 43179 --strictPort
```

In another terminal, run the capture from `apps/web`. Use a different output directory for each revision, and keep the
same viewport and backdrop. Create a private scratch directory if `TMPDIR` is unset:

```sh
mkdir -p ../../.scratch
export TMPDIR="$(mktemp -d "$PWD/../../.scratch/glass-rim.XXXXXX")"
RIM_ALLOW_LEGACY=1 node review/glass-controls/capture-rims.mjs http://127.0.0.1:43179 "$TMPDIR/rim-before"
# After changing the token in this checkout, capture again. For a different checkout, stop Vite,
# start it from that checkout, and also run this command from that checkout's apps/web directory.
node review/glass-controls/capture-rims.mjs http://127.0.0.1:43179 "$TMPDIR/rim-after"
```

The capture entry point must be present in both checkouts. To use an older checkout, copy this review directory into
that checkout without changing its app components or tokens; if the component API has changed, record the mismatch
instead of presenting a reconstructed component as the old one. `RIM_ALLOW_LEGACY=1` is only for the before capture;
it reports specimens that do not yet use the shared rim. Set `RIM_SOFTWARE=1` to disable GPU acceleration on a machine
where hardware rendering is prohibited. The capture checks selected component, token and review sources against the
checkout running the script and saves their hashes in `manifest.json`; it is not a check of every dependency. Stop the
server when finished. Verify the final images on the host and browser used for review.

## Compare with iOS

On the host with Kevin's reference images, crop each reference without including private content. Convert uniformly
from the reference device's native pixel density to both 1x and 2x CSS-pixel scale, preserving the original aspect
ratio. Name each pair `<backdrop>-<kind>.png` and `<backdrop>-<kind>-2x.png`, for `dark` and `light` and each of
`button`, `card`, `modal`, and `pause`. Use a labelled nearest available reference when an exact iOS modal or sheet
sample is unavailable; do not claim it is an exact match.
In the same directory, write `labels.json` with a source label for each of those eight names, for example
`"dark-modal": "iOS capsule (proxy)"`. Every label must identify the source and include `exact` or `proxy`; it is
printed on the comparison so a substitute cannot be mistaken for a like-for-like sample.

```sh
node review/glass-controls/compare-rims.mjs "$TMPDIR/rim-reference-crops" \
  "$TMPDIR/rim-before" "$TMPDIR/rim-after" "$TMPDIR/rim-comparison"
```

Each output places the reference, before and after at the supplied 1x or 2x CSS-pixel scale; the 2x sheet uses the
native 2x captures. The tinted-card sheet reuses the card reference. The script requires all eight reference pairs and
refuses before/after images with different sizes or 2x images whose dimensions are not twice their 1x companions.
Inspect every sheet and record the source, crop, density and any missing exact references with the review card. Do not
commit `assets-local` or the reference crops. A visually verified comparison and Kevin's approval remain necessary;
capturing images or checking the CSS variable does not establish parity.
