# Consolidation notes

Sources read on core main 4bfd4b296 and agent-sprite-forge 0.4.0: gm-pixel-art, gm-sprite-animation (SKILL, pixel-standards,
timing), gm-sprite-forge, generate2dsprite (SKILL, prompt-rules, action-recipes, master-still, palette-and-pixels),
video2dsprite.

## Overlaps (said in two or three places)

- Pixel standards (one scale, nearest, hue-shifted ramps, hard bands, clusters, whole-pixel motion): gm-pixel-art laws 1-10,
  gm-sprite-animation pixel-standards.md and gm-sprite-forge "Finish" all restate them. This skill points to
  pixel-standards.md only.
- Palette lock: pixel-standards, generate2dsprite palette-and-pixels, gm-sprite-forge `pack_colours.py` (that one is for
  3D renders recoloured to a pack, not for generated art).
- Timing: gm-sprite-animation/timing.md (walk 8 frames, 120 ms) and generate2dsprite animation-planning (ticks) agree.

## Conflicts and the choice made

1. **Character animation route.** generate2dsprite says one master still, then one image-to-video clip per action
   (video2dsprite), "sheets are for FX, icons and props". That route needs an xAI/Grok or fal video route; this host has
   only the Codex image CLI. Chosen: image strips per direction from the approved master (action-recipes "Player, four
   directions" is the sheet fallback). Video clips remain the route when a video route exists.
2. **Pixel grid.** gm-sprite-animation says snap to the game grid with `pixel_reduce.py`; generate2dsprite says never
   prompt for a logical grid and the pixel look comes from the finish. In practice `pixel_reduce.py` always refuses
   model output (no clean grid). Chosen: lanczos to the cell, then palette lock with binary alpha (generate2dsprite);
   `pixel_reduce.py` only for output known to be a nearest upscale. Settled for every skill on 2026-12-29 in gm-pixel-art's
   plan-and-spec.md, "From a generated image to the game grid" (#4687).
3. **"Never LANCZOS-scale a finished frame"** (pixel-standards) vs generate2dsprite's lanczos default for generated art.
   Both hold once read as: lanczos only the raw generation down to the cell, then palette-snap; never resample after.
4. **Generated art as production.** gm-sprite-forge: "A generated 2D image is never the production sprite" (lane:clone
   games). gm-sprite-animation source table row 4 allows a generated master plus frames when no pack has it. Chosen: allowed
   for new-design (creative lane) sprites, marked AI-generated, review option until approved; never inside a clone lane.
5. **Finish.** gm-sprite-forge finish C4 (hard bands, local rim, no black outline) targets 3D renders against a pack;
   the generate2dsprite pixel line asks for a strong dark outline. For generated art we take the outline (the
   Earthbound/SNES target); finish C does not apply because there is no albedo/lit pair to band.
6. **Frame count.** gm-sprite-animation: walk 8 frames (4 for tiny top-down); generate2dsprite warns that 4-pose walks
   are sparse and wants `--intentional-low-frame-count`. Chosen: 4 for a 64 px Earthbound-style hero, 8 as the upgrade.
7. **Packs first** (gm-pixel-art law 2, gm-sprite-animation table) vs a bake-off or style redesign that deliberately
   avoids existing art. The skill keeps packs first for production and says when to skip it (no pack fits, or the
   creator asks for a fresh look).

## Gaps found

- No script slices a strip, orders neutral/step frames, mirrors left and writes sheet.json: done by hand (a 20-line
  PIL step). `process --mode player_sheet` expects one 4x4 image; our strips arrive one per generation.
- `process` fits each frame to its own height (`scale_strategy fit`), so body bob is lost; use `preserve` or
  `registered` (`--anchor-px`) when bob matters.
- 64 px downscale erases eye catchlights; no tool checks small-feature survival.
