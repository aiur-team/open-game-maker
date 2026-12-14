# Checks and look rounds

Adapted in part from pixelcore (MIT); see [sources.md](sources.md). **Passing checks is not the goal. Matching the
target comes first:** Kevin's words and approved designs, the game's packs, then the plan and spec. A check says where
to look, not what to do. Look at the image first, then read the numbers.

## The checklist

Numbers are pixelcore's bands, measured at native resolution (an upscaled capture is reduced to its art pixels
first). Where no OGM tool measures a band yet, the column says so: judge it from 4× crops and say in the report that
it was judged by eye.

| check | pass | how |
|---|---|---|
| one pixel size, whole zoom | grid detected, integer period, square blocks | `pixel_qa.py --detect-grid`; a 4× capture where every pixel is one colour |
| readability | every score ≥ 7 | `gm look readability <image>` |
| crisp finish (sprites) | binary alpha on small sprites; hard steps near the pack's 13–52 % | `spritemetrics.crispness` (gm-sprite-forge) |
| lone pixels | ≤ 2.5 % of the frame (good frames 1.4–2.1 %); stars and glints are deliberate and counted, not removed | `pixel_qa.py` orphans; 4× crops |
| flat areas | ≤ 22 % of 9×9 windows with a lightness range under 0.04 (≤ 50 % for a frame that is calm on purpose) | by eye |
| local contrast | median 9×9 lightness range ≥ 0.11 (≥ 0.06 dark scenes) | by eye |
| largest one-colour region | ≤ 2.5 % of the frame | by eye |
| dark plane | lightness under 0.135 on ≤ 40 % of the frame; framing ink darker than the scene | by eye |
| hot pixels | bright and saturated (L > 0.75, S > 0.5) on ≤ 0.5 %: only small emitters | by eye |
| hue spread | not one-hue mush, not a rainbow | by eye |
| repetition | ≤ 14 % of a plane's shapes are twins; under 4 % of the frame is a pixel-for-pixel copy (a pack's tiles excepted) | by eye at 1× and on the albedo |
| forms | every big mass has a lit side and a shade side under the key alone | light-only view |
| light | pools land on things and fall off in steps; no rings, discs or hue jumps; every emitter lights something | light-only view; lit pass against the snapped frame |
| far planes | each keeps its darks; haze rises plane by plane | 4× crop of each plane |
| rigid background | a pan moves background light with its layer and re-forms none of it | two captures 8 and 64 px apart, compared per layer |
| motion | whole pixels; no-pop bands ([motion.md](motion.md)); boil at rest ≤ ~0.4 % of the frame per frame | `gm verify` MP4 at phone size; frame-to-frame diff |
| loops | the frame at t = 0 equals the frame at t = T | two captures and a byte compare |
| determinism | the same seed and time give the same pixels | two captures and a byte compare |
| errors | 0 console errors, 0 exceptions | `gm verify`, `gm qa` |

Two traps:

- **A metric can be true by construction.** Check what a number measures before trusting it.
- **Light painted into albedo can match a reference's statistics and still break everything else.** Lighting a lamp
  must visibly change the frame.

## One operator at a time

A look tuned as one blend cannot be debugged. Prove each part alone:

| to see | look at | it must show |
|---|---|---|
| forms | the frame desaturated, or a normal pass on renders | every large mass reads without colour; relief inside surfaces |
| materials | the albedo pass, or the art before lighting | flat mid-tones with no painted light; each material its own ramp |
| the key alone | fill and lamps off | a lit side and a shade side on every mass; every standing thing throws a shadow the same way |
| the fill alone | key off | shade that holds one readable step, near darker than far |
| lamps | each lamp on in turn | its pool lands on a surface; moving the lamp moves the pool |
| contact | feet, joints, things on floors | nothing floats; a contact shadow under each |
| the air | haze and shafts alone | each plane its own share; no haze on the play band's darks unless meant |
| a region's material | a 4× crop | someone who has not seen the brief can say what the surface is made of |
| one motion | 4 frames of one cycle side by side | the extremes differ; whole pixels; no frame is a blend that never existed |

Prove that a metric responds to its knob before tuning against it: change the knob, re-run, and see the number move.

## Look rounds

**Time box.** Write a budget into the workpad: Kevin's, or 45 min for a still or screen and 90 for a loop or
playable slice.

| milestone | share of the budget |
|---|---|
| read, decompose, write the spec | ≤ 15 % |
| first working version: a lit blockout, or a slice that plays | by 35–45 % |
| look rounds, one every 3–8 min | until 80 % |
| capture, checks, honest notes | the last 20 % |

Stopping at the first working version is the commonest failure. Use the whole budget. Deliver early only when Kevin
asked for speed.

**One round:**

1. Capture with the same camera, time and scale every round: the full frame at 1×, and 4× crops of the focal point,
   the busiest area, the calmest lit area and the darkest area. Put each beside the target at the same pixel scale.
2. LOOK at every image.
3. Write the **3 biggest differences**, biggest first. Each one names where it shows and its lever, for example:
   `r03.1 right cliff is a flat cut-out, the target's masses have ledges -> law 5, relief on the mid plane`.
4. Fix difference 1 with 1–3 changes. Then the next round.
5. Log one line per change: what changed, what got better or worse, and whether it was kept or reverted.

**Rules:**

- A difference that survives two rounds needs a different lever. A word that keeps coming back in the notes
  ("perspective", "faces", "tree repeats") is the biggest difference left.
- Stop refining a region after three passes that do not move it. The fault is upstream: its form, its plane's
  values, or the key.
- **Keep an approved state.** Promote a change only when it is better than the approved state region by region, not
  just different and not just better on one metric. Revert at once when a change makes things worse, even if it
  fixed the number it targeted. Never stack fixes on a regression.
- One round per lever's 1–3 changes. A round per single tweak is a screenshot loop.
- Before the last round, take one fresh full-frame look at 1× and 3× beside the target. The difference you have
  stopped seeing is usually the next fix.

**Levers,** in order:

1. `light`: the light-only view, pools, form inside the shade.
2. `figures`: body plan, faces and hands that read at 1×, 4–5 tones per part.
3. `motion`: one wind, things that react, every large mass moving.
4. `timing`: anticipation, held key, overshoot.
5. `focal`: 2–3 scales of marks, the strongest contrast and the crispest edges where the eye lands.
6. `plain`: the biggest calm area.
7. `framing`: shaped framing ink with a rim.
8. `states`: every UI state.

A game ranks light, figures and motion before detail. A flat light-only view, or a large mass that never moves,
moves its lever to the front.

## Critic pass

A fresh, read-only look with no stake in the work: another agent, or you after switching context. Run one after the
light step, one after detail, and one before delivery.

- **Give it:** the spec, the references and their ignore lists, the captures (final, albedo or unlit, light-only;
  1× and crops beside the target), the previous verdict, and the instruction to look at every capture.
- **Score each dimension 0–100:** style, light, motion, composition and readability, plus feel and performance for
  games. 90 could pass for the reference's own work; 70 is correct but plainly weaker; 50 is a correct block-in.
- **Every finding** carries evidence (a capture and crop), a severity (blocker, major, minor, polish) and a target
  number.
- **Act on it:** blockers and majors first, one finding per change. Re-run the critic on the changed areas only.

## Time traps

- Stopping early, or idling until the 80 % mark. Every round names a lever: spend the minutes there.
- Rounds as screenshots: one tweak per round, no notes.
- Faking a light problem with overlays or palette tricks: a drawn halo over a lamp that lights nothing.
- Sizes read off generated concepts, which draw actors 1.4–2× too big. Size from the pack and the spec.
- Over-production: eight options when one was wanted. Pick one and say why, or follow the game's review rules
  (gm-design-review).
- A fix judged on the wrong build. Make sure the capture is of the build being judged.
- Not verified is not done: the report says which checks ran and which did not.
