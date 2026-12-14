# Light, ramps, depth and accents

Adapted in part from pixelcore (MIT); see [sources.md](sources.md). Numbers are starting points measured on pixelcore's
frames (as at a 360 px short side). A game's packs and Kevin's picks override them.

## Light is lit once (law 3)

Light has one source of truth per pixel:

| art | where its light comes from | never |
|---|---|---|
| pack sprites and tiles | baked into the pack, from the direction its pack doc records | paint more shade, a top-left highlight or a glow onto them |
| clone renders and 3D-to-pixel sheets | the Blender key; finish C bands the lit/albedo ratio into hard steps | hand-shade the finished sheet |
| generated or code-drawn art | a key that matches the pack's direction; shade drawn as whole ramp steps, from that key only | pillow shading (a dark rim and a light centre on every shape) |
| the scene around them | gm-hd2d lights, shafts, clouds and grade | a second lighting system; light drawn as overlays in front of actors |

**The light-only view.** Every round, look at the light on its own:

- for a render, the albedo and lit passes side by side;
- for a scene, the same frame with HD-2D lighting off and on;
- for generated art, the frame desaturated.

The light alone must show the picture's structure: pools that land on things, lit and shaded sides, cast shadows.
Lighting a lamp must visibly change the frame. If the frame matches its reference while the light alone shows
nothing, the light was painted in, and it breaks as soon as anything moves.

**Contrast comes from the ratio, not from dark paint.** Aim for lit : shade of about 1.7–2 : 1 on mid-tone
materials. At 1.2–1.4 : 1 the frame reads flat. Keep the fill under half the key. Fill and grade tint stay near
neutral: hue comes from materials, haze, sky and emitters (a green fill turned rust olive).

**Lit surfaces stop under the emitters.** A lit wall must stay below the lamp's own colours, or it snaps to flame
yellow and the accent is lost. Sunlit white or pale stone needs a neutral white ramp and its warm-lit steps in the
palette, or it goes grey or lavender.

## Ramps, not gradients (law 4)

- **4–10 steps per material ramp, Oklab ΔL 0.06–0.15 between steps.** Shade moves by whole steps. Never blend two
  colours or shade per pixel.
- **Hue shifts along the ramp.** Darks drift cooler toward one shared near-black, lights drift warmer (or toward the
  key's hue), and saturation peaks in the middle. Shared darks glue materials into one picture.
- **2–4 hard bands per material on a sprite** (finish C: `bands`; the pack's crispness: 13–52 % of differing
  neighbour pairs step by dE ≥ 20). Band edges are staggered, never parallel to the outline.
- **Material lines.** Where two materials meet (cloth and skin, metal and leather), draw a 1 px line in the farther
  material's darkest step (finish C: `line_dark`). Kevin asked for this (#1338, `preferences/pixel-finish.json`).
- **Tone drift by patches, not per pixel.** Make about 30 % of an area one step up and 10 % one step down, in patches
  about an eighth of the short side across. Build the patches from the surface's own units (courses, boards,
  blocks), never from a free noise threshold, which draws round camouflage blobs.

## The palette holds the colours light makes

Lighting a material makes in-between colours. If the palette has no entry near them, they snap to an unrelated ramp
(warm light over violet stone turns khaki; a lamp pool on a plain wall shows a grey ring). For each light × material
pair that covers a big area:

1. Capture the lit area before any palette snap (a render's lit pass, or the frame without quantising).
2. Take its colours dark → light (k-means in Oklab; `palette_tool.py` or the forge palette tools).
3. Add them to the palette as a ramp of their own, sliced to the steps that area really paints (body ± 2).
4. Re-capture the whole frame. A new entry is a candidate for every pixel, so other areas can move.

Other rules for the palette:

- Sky, fog, glow and plane tones are palette entries too.
- Saturation stays low except in accents (median HSV saturation about 0.3–0.43; only emitters above about 0.6). A
  deep, saturated lamp colour makes everything it lights snap to one entry ("flat salmon"). A paler tint lifts each
  material along its own ramp.
- Snap the reference to your palette before painting with it. What the reference loses there, your frame can never
  have. A mean ΔE of about 2 is just noticeable; 4+ means the palette cannot paint that reference.
- Pack tilesets are often not quantised (tens of thousands of colours across a set). For pack scenes this section applies
  to the art we add and to effects drawn over pack art, not to the pack itself.

**Dither only in seams.** Dither is allowed only where two steps meet along a gradient, in bands of 6 px or less (sky
bands, a glow edge, a haze edge). If dither would cover half a surface, add a colour instead. On a scrolling layer,
anchor the dither to the layer so it moves with the art and never crawls.

## Depth: planes and haze (law 7)

- **Three value planes.**
  - Framing ink: the darkest colour in the frame, darker than the room it frames. Masses go at the corners and
    ends, never as a constant-width border and never over the action. A frame lighter than the scene reads as pale
    bars.
  - The play band: all the detail, all the contrast, all the light pools.
  - The haze: fewer, paler, closer tones per plane.
- **Haze per plane.** About 24 / 48 / 70 % haze at the first, second and third background planes (a hazy daylight
  scene measured 26 / 59 / 79 %). Far planes carry 2–4 tones at least 0.15 lightness apart, because closer tones
  merge after haze and snap. Features shrink with distance: detail under 3 px on a far plane turns to noise and
  pulls the plane forward.
- **Far planes keep their darks.** Openings at the ramp's lowest step and a shade under every overhang survive the
  haze. Without them, far buildings turn to pale card boxes in daylight.
- **Rigid background.** Behind the play band, every light, haze, shadow and dither term is a function of the pixel's
  position in its own layer (Phaser: the layer's scroll factor; three.js: the plane's own UVs), never of the screen.
  A far plane whose light slides against its silhouettes as the camera moves reads as a projection, and the depth
  collapses. Every background layer scrolls at less than the play band's rate.
- **Calm is never empty.** About 70 % calm, 30 % detail. A big calm area (sky, water, a plain wall) gets 2–4 large
  value steps with narrow seams, a far silhouette one step off the haze, or moving light. Finer noise is the wrong
  fix.
- **Compose with the light.** The far plane sits inside the opening, the mid plane on its rim, the framing ink at
  the edges. Write the light story first, in one sentence: where light enters, its one or two colours, what stays
  dark, what moves. For HD-2D scenes, the light follows Kevin's taste in
  [lighting-design.md](../../gm-hd2d/references/lighting-design.md): several small rays in the top half lighting
  patches of ground, cloud shadows and sunny spots.

## Emissive accents (law 8)

- **Few, small, bright, real.** Use 1–5 per screen. Each one is a handful of emissive pixels from the emitter's own
  ramp, plus a light whose radius is 2–4× the accent's, landing on something. One accent per creature reads best.
- **The glow comes from bloom or a light,** never from a drawn disc, flare or ring. A correct halo lifts its
  surroundings by about +0.02–0.03 luma over 2–3 px. Set small emitters against textured surfaces, where the glow's
  step breaks up; in front of a flat plane they leave a flat disc.
- **Cores stay under white.** A flame needs about 30–40 px at high value to read as fire; at 7 px it reads as a
  speck. Tiny far emitters (a star, a far window) stay dim, or they bloom into discs.
- **Hue contrast is chosen per brief.** An accent reads when it is at least 40° of hue from the scene's dominant
  light. Warm-in-cool is one option, not the rule.
- **Flicker the shape, not the light.** Keep the cast light steady, or within ±5 % smooth (±10 % in a few steps a
  second). Four flickering lamps on big walls changed 5.6 % of the frame every frame.
- **Silhouettes next to strong lights** use the darkest two steps of their ramp, or they turn brown.
