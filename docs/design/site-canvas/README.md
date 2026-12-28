# makeopen.games site canvas export

This is the page as approved on 2026-12-11. The home page has since moved to the canvas page "Home page v3" (#3747),
whose boards are generated from `apps/site/factory/index.html` and `apps/site/public/home/`; those files are its source.

Approved design for the marketing splash at `/` (core #1362). Source: Claude Design canvas "makeopen.games website",
version `1797044355-11d6 + round-4 fixes (Executor, 2026-12-11)` (Kevin approved round 3 on 2026-12-11 and asked to ship it after the round-4 fixes in this export).
Workers cannot open Claude artifacts: this folder is the canvas, byte for byte, with its blobs saved as files.

- `Phone.dc.html` is the page at 390 px (`.site.m`), `Main.dc.html` at 1440 px (`.site.d`). Same sections, same order:
  `#splash`, `#s10` (step 6 Edit while you play), `#s6` (step 7 Play together, yellow), `#s7` (step 8 Every screen),
  `#s8` (step 9 Pick a game, yellow), `#s9` (step 10 Every asset you own), `#end`.
- The markup between `<x-dc>` and `</x-dc>` is plain HTML; `<helmet>` holds head tags (fonts). `support.js` and the
  `<script type="text/x-dc">` block are the canvas runtime: ignore them.
- CSS: `site-new.css` (section layout, splash glows, light-section glows), `site-app.css`, `glass.css`,
  `catalogue.css` (the embedded app screens).
- `<dc-import name="X">` embeds the app screen `X.dc.html` at its `hint-size`, scaled by the `.ns-fit` wrapper.
  `stills/comps/X.webp` is that screen rendered at 2x: putting those images in the device frames is pixel-identical and
  allowed.
- `assets/` holds every image, video and font the canvas uses (file name = canvas blob id). Copy what the site needs into
  `apps/site/public/` under readable names.
- `stills/` holds the canvas rendered at 390 and 1440, per section and full page: the target for the PR's comparison stills.

## Page order
The canvas's "Current site" boards (not exported) are screenshots of today's `/` from the hero to step 5. The live page
is: `#splash` at the top, then the current hero and steps 1 to 5 unchanged, then steps 6 to 10 and `#end` from this
export (`#end` replaces the old closing section). Step 7 is the yellow play-together section from 9ddcafcb3: it must
match `#s6` here.

## Step 6 images
`assets/step6-phone-edit.webp`, `assets/step6-phone-picks.webp` and `assets/step6-desktop-edit.webp` are real Dusk Helm
edit-mode captures. The Executor may replace their bytes with newer captures under the same names: reference them by
path (copy to `apps/site/public/` keeping the names) and don't crop or bake them into other images.
