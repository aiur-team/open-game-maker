# Glass rim review

`index.html` is the earlier control comparison. It loads the generated tokens and library CSS so its dark controls use
the same `component.rim` as the app. `rims.html` captures the actual `GlassButton`, ordinary and tinted `GlassPane`,
`GlassDialog`, and the `MenuPanel` / `PlayRoot` used by the pause menu. The cards and modal use the catalogue's actual
layouts; the pause panel includes its normal shade. It does not run a game.

The capture uses a 390 × 844 CSS-pixel viewport at device scale 2. On checkouts with the #2489 theme tokens, it uses
Dark and Sunrise with the first glow palette held still. Older checkouts use the original flat dark and light
backdrops. Check the backdrop recorded in `manifest.json` before labeling a capture as light mode. The browser's
`prefers-color-scheme` matches the selected appearance for the pause panel. Each capture includes eight CSS pixels
around the component where the viewport permits. The `-2x` image preserves native two-device-pixel rendering, and the
1x image is downsampled from it. The script checks that each rim resolves to the shared token. Inspect the captures
to verify rim visibility and geometry.

## Capture a before and after

From `apps/web`, build the workspace dependencies and serve the checkout on loopback in one terminal:

```sh
pnpm run build:deps
pnpm exec vite --host 127.0.0.1 --port 43179 --strictPort
```

In another terminal, run the capture from `apps/web`. Give each run a new output directory, and keep the same viewport
and backdrop. Create a private scratch directory if `TMPDIR` is unset:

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
Capture both revisions with the same theme or flat backdrop so that the rim is the visual difference. The comparator
checks the recorded backdrops and requires matching crop positions for themed captures. For older manifests without
backdrop values, use a flat backdrop and verify the match visually, or recapture both revisions. Inspect every sheet
and record the source, crop, density and any missing exact references with the review card. The relay limits staged
image width to 1600 px. Include edge crops within that limit and provide the original PNGs alongside the card so
reviewers can inspect the rim at 100% zoom. Keep reference crops under `assets-local`. Apply the tuned token to the app
after Kevin approves the comparison.
