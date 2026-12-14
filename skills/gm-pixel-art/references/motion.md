# Motion, determinism and sizes

Adapted in part from pixelcore (MIT); see [sources.md](sources.md). Sprite frame counts and timing per action are in
[gm-sprite-animation](../../gm-sprite-animation/SKILL.md). This file covers the rules every moving pixel follows.

## The laws of motion

| law | why | how |
|---|---|---|
| **Whole pixels.** Nothing is placed or resampled at a fraction | a shape moved half a pixel is redrawn with different pixels every frame: it shimmers | interpolate only the root, round it once, and keep every part at a whole-pixel offset from it (parts rounded separately shimmer against each other) |
| **Held steps.** Soft motion changes a few times a second | pixels that change every frame with no tone travelling read as boil | 6–12 held poses per cycle; sway and drift updated at about 8 Hz |
| **No pops** | a jump of more than a couple of pixels with no in-between reads as a glitch | stay inside the bands below; states cross-fade; things enter from off frame or behind something |
| **One source per cause** | private sines read as machinery; one phase for all reads as a metronome | one wind field sampled at each thing's own position, with its own gain |
| **Follow-through** | a hung thing that moves exactly with its support looks glued on | what hangs lags 80–120 ms behind and overshoots once; each link further out trails 5–12 % of the cycle |
| **Loops close exactly** | a seam is seen every time round | every motion is a pure function of time with whole cycles per loop; the frame at t = T equals t = 0 pixel for pixel |
| **Rigid background** | a far thing that slides against its plane breaks the depth | movers behind the play band live in their layer's own pixels |
| **Seeded** | captures, seams and reviews must repeat | seeded random generators, time counted in ticks, never `Math.random` or the wall clock |
| **Size floor** | under 2 px of travel a mover reads as noise; one that crosses more than its width in a tick strobes | check the smallest frame you ship |

## No-pop bands (per 60 Hz tick)

| band | limit |
|---|---|
| silhouette width change | ≤ 4 px (a one-tick mirror flip measured 9) |
| silhouette height change | ≤ 3 px |
| eye travel | ≤ 4 px |
| a prop appearing | ≤ 5 px |
| a planted foot | 0 px slide, counted on drawn pixels |
| idle stillness | a living thing changes a pixel at least every 12–20 ticks: a 1 px breath every ~2.4 s, blinks, wind on straps |
| environment sway | visible but small: median about 1.5 px, 90th percentile about 3.5 px; under 1 px reads as static |
| boil at rest | ≤ 1 % of play-band pixels change colour per 0.25 s, ≤ 0.2 % of the background |

Urgent actions (a strike, a dash, a hurt) may snap. A turn takes about 7 ticks through a narrowed view.

## Timing from observation

Don't invent a sine. Read four things off a clip, a reference GIF, or the motion you can picture:

| read | how | becomes |
|---|---|---|
| period | frames between two like poses ÷ frame rate | the cycle length |
| extremes | the two poses furthest apart | amplitude (half their difference) and bias (their middle) |
| timing between them | as long out as back: sine; lingers at the ends: hold; quick out, slow back: skewed; touches down and leaves at speed: bounce | the ease |
| order of parts | the part nearest the driver leads; each one further out trails | per-part lag |

A clip is the authority for phase order and relative amplitude, not for absolute speed or design. In a game,
gameplay numbers override animation timing. With no clip, time it from physics and say so: a pendulum's period grows
with the square root of its length, living things breathe every 3–5 s and blink every 2–6 s. The two extremes of
any cycle differ by at least 3 px at the drawn size; less does not read as motion. Every action gets an
anticipation, a held key and a settle, even at two frames each.

## A scene that is alive

- One wind for everything that hangs or grows; two unrelated winds read as two unrelated pictures.
- Every plane has at least one mover in its own pixels, and every large mass (a sea, a sky, a field of grass) moves
  too: rows that slide, crest marks one step lighter, cloud shadow crossing it. A small mover crossing a dead third
  of the frame does not count.
- Light that moves (cloud shadow) moves as flat masses by whole pixels, so only their edges change. Never drift
  noise through fog or haze in a lit scene: every pixel re-snaps and the frame boils.

## Figure sizes and detail (when no pack sets them)

The pack's own figures set the size in a pack game (the pack doc records its cells and body sizes). Without
one, at a 360 px short side:

| role | game | scene, film, loop |
|---|---|---|
| hero | 24–32 px (7–9 %) | 40–64 px (11–18 %) as the subject |
| secondary actor | 14–40 px | 24–48 px |
| boss, big creature | 60–180 px | 80–200 px |
| background crowd | 10–16 px | 10–20 px, hazed by its plane |
| ambient life | 2–8 px | 3–10 px |

Detail follows height:

| height | materials | steps per material | colours on the figure |
|---|---|---|---|
| ≤ 12 px | 1–2 | 2 | 3–5 |
| 12–24 px | 2–3 | 3–4 | 6–12 |
| 24–48 px | 2–5 | 4–5 | 9–20 |
| 48–100 px | 2–8 | 5–7 | 14–36 |

Size props from the figure (a door about 1.3 × its height), never by eye.

Readability tests at 1×:

- Filled black, the silhouette still says what it is, which way it faces and what it is doing. Limbs show outside
  the body on at least one side.
- The head is at least 7–8 px at 24 px and up.
- Value separation from what is behind it is at least 0.10.

Faces under 30 px: one eye pixel or a 2×2 accent, no mouth.
