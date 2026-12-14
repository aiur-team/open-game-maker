# Aspect sets

Every image a player or the creator sees (thumbnail, logo lockup, title and loading art, backgrounds, panels, HUD
mocks, and the review images themselves) is made for every viewport (creator, 2026-11-20: "make all images work for
all device sizes and aspect ratios include phones"). A round with only a wide desktop image is not ready to post.

## The viewports and limits (from `@ogm/contracts` `image-slots.ts`)

| Viewport | CSS px | Broker `--aspect` to generate from |
|---|---|---|
| phone-portrait | 390x844 | `9:16` (1024x1536) |
| phone-landscape | 844x390 | `16:9` (1536x1024) |
| tablet-portrait | 820x1180 | `2:3` (1024x1536) |
| tablet-landscape | 1180x820 | `3:2` (1536x1024) |
| desktop | 1920x1080 | `16:9` (1536x1024) |

Review media uses the four phone and tablet viewports; logo, loading, title, background and HUD panel slots use all
five. Limits `gm check images` enforces: a 5% safe margin on every edge (plus the device safe-area inset), text at least
16 px tall at display size, icons at least 12 px, contrast at least 4.5:1 for text and 3:1 for large text and key
visuals. The tile slot is 16:9 at 175-240 px wide: test the thumbnail at that size, not at full size.

Phone portrait (390x844, about 9:19.5) is narrower than any broker size: cropping a 1024x1536 render to it keeps the
middle 709 px of width. Ask for the subject and every HUD element inside the central 70% of the width, with ground that
can lose its sides, then crop the sides; never stretch, never add bars. Write the crop into the image's record.

## Two ways to fill a slot

1. **Layered** (best for title, loading, logo lockups, thumbnails): one background plate larger than every ratio, plus
   foreground layers (logo, characters) placed per viewport with an anchor (`x`, `y`, `width` as 0-1 fractions).
   Declare it in `gm.manifest.json` `images.<slot>` with `mode: "layered"`, a `plate` and `layers` (each `src` under
   `media/` in the game's `public/`, with per-viewport `anchors`), then `gm images compose` writes every
   variant and `gm check images` verifies sizes and safe areas.
2. **Per-ratio** (best for a full play-screen mock, whose layout changes with orientation): one generation per
   viewport with the same baseline prompt card and refs, the HUD re-laid out for that orientation. Declare it with
   `mode: "per-ratio"` and one `variants` path per viewport.

A review mock that is not yet a shipped slot uses the same two methods and records the ratios and anchors in the
round's `recipe.json`, so the build can serve the right one later.

## Order in a round

Post phone portrait first, each composite at its real display size (a 390x844 phone mock shown at 390 px wide, not
blown up), then phone landscape, tablet, desktop. Readability is judged at display size: a HUD that only reads when
zoomed fails.
