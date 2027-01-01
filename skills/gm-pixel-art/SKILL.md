---
name: gm-pixel-art
description: Load for pixel-art craft in any game or mock - a pixel scene, setting, screen, sprite, prop, tile or effect that must read as clean, lit, layered pixel art; planning a pixel frame from a reference or from words; judging a pixel build that looks flat, fuzzy, speckled, stamped, washed out or blurry; pixel lighting, ramps, palettes, depth layers and haze; pixel motion that shimmers or boils.
---

# Pixel art

The craft that makes a pixel frame read as one lit, layered, living picture, on top of what the game's packs already
are. Packs come first and their conventions win over every rule here: the game's set skill (`gm-set-<set>`) and its
pack docs (Open-Games `docs/packs/<pack>.md`) say what its packs measure. This skill covers the laws, the plan,
and the checks. Other skills own the tools:

- sprite rules and frame timing: [pixel-standards.md](../gm-sprite/references/pixel-standards.md) and
  [gm-sprite](../gm-sprite/SKILL.md);
- the crisp 3D-to-pixel finish C (hard shade bands, material lines, local rim): `pixel_finish_c.py` in
  [gm-sprite-forge](../gm-sprite-forge/SKILL.md). Use the newest reviewed finish iteration, not a fixed variant: far
  fewer black lines, never over faces, faces not grey, a fully automatic mask at any angle, judged like for like
  (preference `pixel-finish`, Kevin 2026-11-25);
- HD-2D light, depth blur and particles on Phaser 4 or three.js: [gm-hd2d](../gm-hd2d/SKILL.md);
- effects: [gm-vfx](../gm-vfx/SKILL.md).

## When to use it

Before building or changing any pixel scene, setting, screen or sprite set (write the plan and spec); when a pixel
build or mock reads wrong (run the checks, name the law it breaks); when briefing a pixel-style image mock
([plan-and-spec.md](references/plan-and-spec.md), Generated references).

## The laws (each with its reason and what the frame looks like broken)

1. **One art pixel, one size, whole-number zoom.** Nearest filtering, no mipmaps, camera and sprites on whole
   pixels, and never a stretched image (preferences `pixel-integer-scale`, `image-distortion`). *Why:* resampling
   makes pixels of unequal size. *Broken:* a blurry upscale, mixels (a 2×2 sword on a 1× hero), edges that crawl
   as the camera moves.
2. **Packs first; new art matches the pack.** Use a pack sheet, then a variant, then a clone render, and only then
   generated or code-drawn art ([gm-sprite](../gm-sprite/SKILL.md), Pick the source). Measure
   the pack's grid, cell size, colours, outline and alpha, and copy those. A pack's own repeats, outlines or palette
   beat the defaults below. *Why:* one game is one style. *Broken:* a sprite from another game: wrong pixel size,
   black outline next to a pack's darkened local rim, soft edges next to binary alpha.
3. **Light is lit once.** Pack sprites already carry their light (measure its direction; the pack doc records it). Never paint more
   shade or glow on them. Art we make starts as unlit mid-tone albedo, and the light comes from one place: the
   render's key (finish C bands the lit/albedo ratio) or the scene's HD-2D lights. Look at the light-only view
   every round. *Why:* painted shade gets lit a second time and ignores every lamp. *Broken:* pillow shading, a
   shade side that stays put when the lamp moves, a light-only view with no structure.
4. **Hard bands on ramps that hold the colours light makes.** 2–4 shade bands per material, each a step of a
   hue-shifted ramp (darks cooler, lights warmer, shared near-black). Clear lines where materials meet. For every
   light × material pair that covers a big area, add the colours that light makes to the ramp. *Why:* smooth
   falloff through a palette draws rings, and a lit colour with no entry snaps to another hue. *Broken:* fuzz
   (finish B: 1 % hard steps against the pack's 13–52 %), contour rings round a lamp, stone gone khaki under warm
   light, skin and cloth merged.
5. **Every big mass is a form, not a fill.** Under the key alone, each large mass shows a lit side and a shade side,
   with relief inside it. *Why:* a flat fill gives the light nothing to model. *Broken:* a cut-out, however good its
   colour.
6. **Clusters, not speckle.** Marks are 2 px or more. A 1 px line is allowed only when it is connected along its
   length. A single pixel is allowed only when it means something (an eye, a glint, a star). Texture follows the
   structure (courses, boards, blocks), never free noise. *Why:* a lone pixel breaks up under light and palette.
   *Broken:* mould-like noise, round camouflage blobs on a wall, boil between frames.
7. **Depth is planes, with haze per plane.** Use three value planes: dark framing near the camera, all the contrast
   and detail in the play band, and pale haze behind. Each farther plane gets fewer, paler, closer tones and larger
   marks. Far darks are kept on purpose: openings and undersides. Background light is a function of the layer's own
   pixels, never of the screen. About 70 % of the frame is calm and 30 % is detail, and calm is never empty.
   *Why:* value and haze carry the depth. *Broken:* cards on a stage, far buildings washed to pale boxes, light
   that slides across a background as it scrolls.
8. **Emissive accents are few, small and real.** Each is a handful of bright pixels plus a real light that lands on
   something. The glow comes from bloom or an HD-2D light, never from a drawn halo. Flicker the flame's pixels and
   hold its cast light steady. *Why:* a drawn halo lies about the light. *Broken:* soap-bubble discs, grey or violet
   rings round lamps, a whole room that pumps with one flicker.
9. **Motion in whole pixels, held steps, shared causes.** Use a fixed tick, 6–12 held poses per cycle, one wind for
   everything that sways, follow-through on what hangs, and no pops. *Why:* sub-pixel motion shimmers, per-frame
   noise boils, and private sines read as machinery. *Broken:* crawl, boil, a field of plants swaying like
   metronomes, a sprite that jumps a state in one frame.
10. **Seeded, and sized from the frame.** Use a seeded random generator, never `Math.random` in art or layout, and
    count time in ticks. Sizes are shares of the frame's short side, and the smallest thing that must read sets the
    pixel floor: an eye 1 px, a pattern cell 3 px, a figure that acts about 14 px. *Why:* captures, loop seams and
    reviews must repeat exactly, and detail under its floor turns to noise. *Broken:* two captures of one build
    that differ, a loop that jumps at the seam, detail that dissolves on a phone.

## Plan, then spec, before any pixels

The details and worked tables are in [plan-and-spec.md](references/plan-and-spec.md).

1. **Decide what each input is the authority for.** Kevin's words win, then the game's packs and approved designs,
   then a reference picture, then these laws, then examples, then metrics. A photo gives layout, the key and the
   mood. A pixel reference gives pixel size, ramp count, cluster size and edges. A clip gives motion order and
   amplitude. None of them is ever traced or used as a texture.
2. **Decompose.** Write one row per visible thing: `PLANE | SHAPE | FORM | MATERIAL | LIGHT | MOTION | SOURCE`.
   Squint to find 3–5 value bands (they become planes). Trace 6–20 masses as boxes in fractions of the frame. Name
   each form from where its light sits, each material by its repeating unit, the key and every local light, and
   what moves. `SOURCE` is the pack asset, a variant, a clone render, generated art or code. Describe each row by
   its properties ("a far ridge, relief, matte, takes haze, still"), never by its name alone.
3. **Choose the frame.** The pack decides it when it can (its cell sizes and tile, from the pack doc). Otherwise
   the short side must be at least the pixel floor divided by the thing's share of the frame. Then take the smallest
   size that shows at a whole-number scale on a phone.
4. **Write the spec** in the ticket workpad. Every line takes numbers:

```text
FRAME      W×H and why (smallest thing that must read: … px); zoom; camera and view
INPUT      what was given, what each is the authority for, what is dropped as accident
SOURCES    per mass: pack asset / variant / clone render / generated / code
PLANES     per plane: contents, value range, haze share, detail; who holds the darkest dark and lightest light
SHAPES     the 6–20 masses as boxes in fractions; edge treatment; which recur (vary them)
FORMS      per mass: flat | plane (pitch, facing) | round | relief
MATERIALS  per mass: ramp; repeating unit and its size; response (matte, glossy, emissive)
LIGHT      the light story in one sentence; key direction and colour; fill; each lamp and what it lands on; haze
MOTION     per plane at least one mover: thing → cause → period and amplitude; loop length
PALETTE    ramps dark → light, the light × material mixes, the accent and how rare it is
QA         3–8 named regions and what each must read as; BANNED: what this build will not do
```

5. **Audit the spec:** would you write this exact spec for any similar prompt? If so, push the silhouettes, the
   materials' units, the palette and the motion toward this subject's own world.
6. **Blockout first.** Put flat masses at their final depth and value, with one key and one light, and check that
   they read at thumbnail size. Then prove one surface end to end (form, material, each light, one motion) before
   dressing the rest. Never polish a frame whose big shapes or light are wrong.

## The checks

These are look rounds on a time box. The thresholds, tools and the one-operator-at-a-time views are in
[checks-and-rounds.md](references/checks-and-rounds.md).

- **Time box.** Write a budget in the workpad (default 45 min for a still or screen, 90 for a loop or a playable
  slice). The first working version (a lit blockout, or a slice that plays) lands by 35–45 %. Look rounds run until
  80 %. The last 20 % goes to capture, checks and notes. A first working version is not the deliverable.
- **Each round, every 3–8 min:** capture at 1× and 4× crops of the focal area, the busiest area and the calmest
  area, beside the target at the same pixel scale. Write the **3 biggest differences, biggest first**, each with
  where it shows and the law it breaks. Fix the first one. A difference that survives two rounds needs a different
  lever. After three passes that do not move a region, the fault is upstream: its form, its plane's values, or the
  key.
- **Per family:**
  - scale: grid detected and whole;
  - planes: value order holds when you squint;
  - forms: every mass has a lit side and a shade side under the key alone;
  - materials: at 4×, someone who has not seen the brief can say what each surface is made of;
  - light: the light-only view shows the structure, with no rings or discs;
  - clusters: lone pixels ≤ 2.5 %;
  - repetition: nothing stamped twice outside a pack's tiles;
  - motion: whole pixels, no boil at rest, loops identical at t = 0 and t = T;
  - frame: the same seed and time give the same pixels.
- **Tools:** `gm look readability <image>` (every score at least 7), `pixel_qa.py --detect-grid` and its orphans
  count (codeart2d), `spritemetrics.crispness` (gm-sprite-forge), and `gm verify` for the MP4 at phone size.
- **Checks are a floor.** A frame can pass every number and still be wrong. A frame that matches its target and
  fails a band means the band is wrong for this subject: write down the gap and why. Report which checks ran and
  which did not.

## References

[light-and-palette.md](references/light-and-palette.md) (laws 3–8), [motion.md](references/motion.md) (laws 9–10,
figure sizes), [living-water.md](references/living-water.md) (read when a scene has open water, or needs rain, lamps or
reflections), [sources.md](references/sources.md) (pixelcore credit and MIT notice, and what was dropped and why).

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § Character and item skins](../gm-core/references/external-resources.md#character-and-item-skins).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm look readability`, `gm shot`, `gm verify`, `gm py`.
