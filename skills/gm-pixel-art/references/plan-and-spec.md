# Plan and spec: from any input to a pixel frame

Adapted in part from pixelcore (MIT); see [sources.md](sources.md). Use it with the spec template in
[SKILL.md](../SKILL.md).

## What each input is the authority for

| input | authority for | you supply | traps |
|---|---|---|---|
| Kevin's words only | what is in the frame: nouns become shapes, adjectives become materials and light, verbs become motion | everything else, decided from the subject's own materials, place and light, and written down | defaulting to the last game's subject, palette or layout |
| the game's packs and approved designs | grid, cell size, palette behaviour, outline, alpha, camera, light direction, UI metrics | only what is new; match it before any default here | "improving" the pack's look; a second pixel size |
| a photo or painting | layout, the key's direction and colour, mood, the forms of the masses | pixel handling, perspective re-staged as planes, gradients as ramp steps | tracing it, using it as a texture, keeping its lens accidents |
| a pixel-art reference | pixel size, ramp count, cluster size, edge handling, how much is outline | its painted light read as the key; your own subject | copying its sprites, mixing its grid with yours |
| a sketch or layout | placement and proportion; a line is a boundary, not an outline | form, material, light, motion | rendering the lines, reading hatching as texture |
| a clip or GIF | motion: the order of phases, relative amplitude, what follows what | absolute speed, design | copying frames |
| a generated image | as a painting (as pixel art only if its grid tests strong) | the same | trusting its "pixels": most are off-grid |

When inputs disagree, each wins only for the property it was given for, and one line in the spec says which input
wins for what. Never average them.

## The decomposition pass

Make the same pass for every input. Write one row per visible thing:
`PLANE | SHAPE | FORM | MATERIAL | LIGHT | MOTION | SOURCE`.

1. **Squint for value.** 3–5 value bands become the planes. Note each band's darkest and lightest tone, and which
   band holds the frame's darkest dark and lightest light.
2. **Trace each big silhouette** as a box or a short outline in fractions of the frame: 6–20 masses. What overlaps
   what is the depth order.
3. **Name each form from where its light sits.**
   - One tone across it: face-on.
   - A steady change across it, converging edges, or marks that crowd together: a tilted plane.
   - A lit side, a body and a shade side with a soft turn: round.
   - Irregular patches of light and shade: relief.
   - Repeating lit and shaded stripes: ridged.
4. **Name each material by its repeating unit** (what repeats, how big against the frame, which way it runs) and by
   its response to light: matte, glossy, mirroring, lit through, emissive.
5. **Find the light.** Read the key's direction from the shadows and lit sides, and its colour from a lit neutral.
   Then note how deep the shade goes near and far, each local light and what it lands on, what the air does, and
   what reflects.
6. **Say what moves and why** ([motion.md](motion.md)). A still input says nothing about motion: decide it from what
   each thing is made of and how it is held.
7. **SOURCE:** a pack asset (`gm assets search`), a variant (gm-asset-variants), a clone render (gm-sprite-forge),
   a generated image (broker only), or code (codeart2d, last resort).

With words only, steps 1–5 are decisions instead of readings. Make them in the same order and write down each one
with its reason. **The row is about properties, not names.** "A far ridge, relief, clumps a fiftieth of the short
side, matte, takes haze, still" can be built at any size. "Mountains" can't be built until someone writes that row.

## Choosing the frame

1. Take the aspect from the deliverable: the phone in portrait and landscape, tablet, desktop (phone first).
2. When the game's pack sets the grid, use it: its character cells and tile size, from the pack doc
   (Open-Games `docs/packs/<pack>.md`).
3. Otherwise find the smallest thing that must read and its pixel floor: a pattern cell, ridge or facet 3 px; a
   part of a recurring object 3 px; a joint or an eye 1 px; text its font's height; a figure that acts about 14 px;
   a game hero about 24 px.
4. The short side must be at least the floor divided by that thing's share of the frame. For example, a 3 px cell on
   a thing that spans a fiftieth of the short side needs 150 px or more.
5. Take the smallest size that satisfies step 4 and still shows at a whole-number scale on the target. Fewer pixels
   mean more style and less to keep consistent. A thing under its floor is a reason to change the frame or the
   framing, never to draw smaller.

## Perspective becomes planes

| in the reference | becomes |
|---|---|
| far things smaller, paler, bluer, less detailed | planes, each with a size class, a value range, a haze share and a detail level |
| a ground or floor running to a horizon | one surface whose rows converge; things on it shrink and crowd toward the horizon in clear size bands |
| a wall running into depth, a box seen from above | surfaces with their own axes; patterns laid along those axes, never in screen pixels |
| an isometric pack | the pack's projection; new pieces use its tile diamond and its light |

Decide the eye line first. Every converging surface shares it.

## Intent or accident

| in the input | usually | do |
|---|---|---|
| blur, grain, compression blocks, lens distortion, vignette | the medium | drop it |
| a watermark, caption, app chrome, cursor | not the picture | drop it (BANNED line) |
| blown highlights, crushed blacks | exposure | restore the range; lift blacks to the palette's ink |
| one hue over everything | sometimes the mood, sometimes the camera | follow the brief's adjectives; otherwise put the hue in the light, not the materials |
| an exact repeat | a tile in pixel art, a real copy in a photo | keep a pack's tiles; vary everything else |
| outlines | a style choice | keep them only when the game's packs have them |
| painted shadows and highlights | how a still shows light | read them as the key and the lamps; do not copy them into new albedo |

List what you drop in the spec, so a later round does not "fix" the build back toward it.

## Brief words to numbers

| Kevin says | decide |
|---|---|
| cosy, warm | warm key or lamp pools on mid-tone materials; low but not black fill; small bright accents |
| moody, dark, lonely | night or a closed room; low fill; pools in darkness; three dark tones (framing ink < room black < silhouettes); 1–2 accents |
| misty, dreamy, vast | three background planes, haze rising plane by plane; contrast only in the play band |
| crisp, sunny, noon | strong key, mostly from above; hard cast shadows; light haze; light-only view spread ≥ 2:1 lit to shade |
| retro, chunky | a smaller canvas, not fewer colours or outlines |
| detailed, lush | a larger canvas; more clusters in the play band, never in the haze; keep 30 % calm |

## Generated references (pixel-style mocks)

Mocks go through gm-image-mock's broker with real pack refs attached. These rules keep the output on a grid:

- Attach 4× nearest-neighbour crops of the pack's art as style inputs, not whole downscaled frames. Use 2–3 crops of
  different moods with no text or strong subject, and state the input order (image 1 = the master style reference).
- Put numbers in the prompt: "drawn at one quarter of the output size and enlarged 4x with nearest neighbour, every
  art pixel an exact square block of one flat colour"; "light falloff as 2 to 4 flat stepped bands"; "no
  anti-aliasing, no blur, no gradients, no airbrushed glows"; an actor about 1/N of the frame height. "No gradients"
  alone was not enough.
- Keep the style paragraph identical across requests; change only the scene paragraph.
- Check the grid on every take before judging taste (`pixel_qa.py --detect-grid`). Then follow the
  next section with the keeper.
- Refine by numbered corrections ("keep X exactly, change only: 1. … 2. …"). When a take ignores them, reroll from
  the other candidate instead of pushing.
- **Ignore list** (generated images drift on these, so never copy them): actors and props 1.4–2× too big, a second
  eye or changing limb counts, off-grid pixels (copy proportions, not pixels), crushed near-pure-black darks,
  blended edge colours (take ramps from flat interiors), mixed perspective, duplicated props, text, and light drawn
  as airbrushed glows (take only where light falls and how many steps it has).

## From a generated image to the game grid

The tools are in `vendor/sprite-forge/generate2dsprite/scripts/`. Let the image decide the route:

1. **It has a clean grid** (`pixel_reduce.py` accepts it): that script takes one colour per block. This is the exact
   route, and the usual one for a picture drawn as a 4x nearest enlargement.
2. **It has none** (`pixel_reduce.py` stops with "no clean grid", as it does for most model images): never `--force` it.
   Scale the raw image down to its cell once with Lanczos (`generate2dsprite.py process --resampler lanczos`).
3. **A pose card gave it the grid:** the extractor of the [pose-card method](../../gm-sprite/references/new-character.md#the-other-method-a-pose-card) reads the
   blocks.

After any of the three, lock the palette with binary alpha (`palette_tool.py`). From then on the frame is finished: scale
it only by whole numbers with nearest filtering.
