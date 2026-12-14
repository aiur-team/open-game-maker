---
name: gm-design-pixel-code
description: Use when a creator wants a pixel-art character with a 4-direction walk cycle and a scene drawn WITHOUT an image model (code-drawn, zero generations, palette-exact), from a text brief. Builds on the agent-sprite-forge codeart2d skill; ships a working generator (hero + walk sheet + circus scene + clip).
---

# gm-design-pixel-code

Draw pixel art as code: palette-indexed masks, 3-tone shading lit top-left, a coloured outline per
part, an integer grid, hand-keyed walk poses. No image model, 0 generations, so no Codex spend and
no AI-reference rights question. Disclose the result as code-drawn (`art_source: "code"`).
Companion skill: `agent-sprite-forge:codeart2d` (PixelSpec, autotiles, FX, QA). Read its
`references/style-envelope.md` first; it rates code art best up to ~48 px and "possible" at 49-64 px
(this skill's 56 px hero lives in that second band: flat shading, long authoring).

Reference run: `scripts/pixel_code.py` (PIL + numpy only). Run it with
`~/.local/share/ogm/forge-venv/bin/python -I scripts/pixel_code.py <outdir>`; it writes `sheet.png`,
`sheet.json`, `sheet-zoom4x.png`, `scene.png`, `walk.mp4`, `walk.gif`. Change the brief by editing
`PAL`, `draw_head`, `draw_char`, `scene` (one file, ~250 lines).

## Method (in this order)

1. **Brief to parts list.** Write the character as parts back to front: back arm, far leg,
   near leg, shorts, torso, head (face, hair), near arm. Every part is one mask.
2. **Palette first.** Per material four colours: base, light, dark, outline. Outline is the dark
   shade of the material's own hue (skin brown, hair amber, shorts navy), never black. Eyes and
   mouth are the only near-black. Keep to ~25 colours total.
3. **Masks, not strokes.** Draw each part as an aliased PIL `'1'` mask (ellipse, rect, thick
   line). Never antialias, never resize with a smoothing filter, never rotate.
4. **Shade by mask shifting** (`part()`): light = mask pixels whose up-left neighbours are
   outside the mask (t px band), dark = same toward bottom-right, outline = 4-neighbour dilation
   minus mask. This gives a consistent top-left light on every part with no hand shading.
   Use t=2 on big parts (head, hair), t=1 on limbs, t=0 on tiny ones.
5. **Face from boxes.** Huge dark eyes are 5x7 boxes with a lighter bottom row, a 2x2 white
   catchlight top-left and a 1 px one bottom-right; cheeks 3x2 pink; mouth 2x1. Place them at
   fixed offsets from the head centre so they never swim between frames.
6. **Hair is a mask difference**: hair = head ellipse AND (above a hairline curve OR side locks).
   The curve is low on one side and lifts on the other to give the swoop; a small ellipse on top is
   the tuft; a ring band (radius 6-8.5, upper-left only) is the highlight.
7. **Three views, one mirror.** Draw down, right and up; left is `FLIP_LEFT_RIGHT` of right (note
   the swoop flips, which is fine). The up view is all hair plus strand lines and a darker nape.
8. **Walk table, 6 phases** (`WALK`): contact, down, passing for foot A then the same for B.
   Per phase: (foot dx, lift) for both feet and a body `drop` (contact 1, down 2, passing 0).
   Planted feet always sit on the same ground row; lifted feet shorten the leg. Arms swing opposite
   to the same-side leg (dx * -0.6 vertical in front/back views, * -0.8 horizontal in profile).
   In front and back views "forward" is vertical: front foot +1 row, back foot -1 row.
9. **Foot anchor** is the bottom-centre of the cell (32, 61); the scene composites at
   `(x - 32, y - 61)` so feet are the position.
10. **Scene**: striped tent as alternating polygons from an apex, banded (not dithered) darkening
    toward the top, tiered stands with 5 px audience, ring as an ellipse with alternating curb
    polygons and three sand tones, poles, bulb strings that twinkle by `frame // 6`.
11. **Clip**: composite the cell onto the scene per frame, step 3 px per frame at 12 fps (one
    6-frame cycle = 18 px = two 9 px steps, so feet do not slide), nearest-neighbour scale to
    1280x720, `libx264 -crf 16 yuv420p +faststart`; GIF via palettegen with `dither=none`.

## Verify (gm-verify, mandatory)

- View `sheet-zoom4x.png` with Read: head identical between frames of a row, legs form a V (not
  an X) at contact, one leg hidden at passing, eyes in the same place.
- Count alpha values: only 0 and 255. Count unique colours (< ~40).
- Pull 3 frames from the mp4 (`select='eq(n,20)+eq(n,62)+eq(n,95)',tile=3x1`) and look.
- Heavy ffmpeg runs go through `systemd-run --user --scope --slice=ogm-heavy.slice nice -n 10`.

## Known limits (state them on the card)

- Profile arm reads as a skin-coloured diagonal over the shirt; a proper sleeve and hand shape
  would need a third arm pose.
- Hands, ears and shoes are 3-6 px blocks: identity comes from palette and silhouette, not detail.
- 56 px tall gives flat shading; likeness and painterly detail need the image route.
- Never trace an existing game's sprite grids into the script; draw from the brief.
