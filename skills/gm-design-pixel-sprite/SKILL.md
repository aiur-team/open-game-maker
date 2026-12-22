---
name: gm-design-pixel-sprite
description: Load to make a NEW pixel-art character sprite sheet with a walk cycle (and its scene) from a text description, with no pack to clone - a hero, NPC or mob in 4 directions, snapped to a pixel grid, palette-locked, animated and verified. One ordered pipeline over gm-pixel-art, gm-sprite-animation, gm-sprite-forge and the agent-sprite-forge skills. Not for lane:clone pack rebuilds (gm-sprite-forge), 3D-to-pixel renders, or non-pixel HD art.
---

# Design a pixel character and walk cycle

Our existing pixel skills each own one slice; this is the order to use them in when nothing in the packs fits
(`gm-assets` first: a pack sheet, then a variant, then a clone always beat generating). Conflicts between the sources
and how this skill resolves them: [consolidation-notes.md](references/consolidation-notes.md). Tool paths below are
under `skills/vendor/sprite-forge/` (`$SF`); run them with `~/.local/share/ogm/forge-venv/bin/python -I` on the host
or `gm py --`. Image generation goes only through `generate2dmedia/scripts/route_media.py` (Codex CLI fallback, no
key, no reference needed; the broker rules of `gm-image-mock` apply to mocks that attach pack art). Before any pack
card goes to a model as a reference, run `gm sprite-forge handoff <card-id>... --route <route>` (`mock-broker` for the
broker) and send nothing it refuses: it checks `style-reference`, `vision-input` off the broker and `local-only`.

Each image generation is about 3 minutes and counts against Codex; plan the count first (master 1-2, one strip per
direction, scene 1-2, 2 spare). Run independent generations as background commands and block on `until [ -f out ]`.

## 1. Spec (words are the authority)

Write the plan before pixels ([gm-pixel-art](../gm-pixel-art/SKILL.md) plan-and-spec): size (cell 64x64, body
48-64 px, foot anchor), directions, frames, palette budget, camera. Identity as a long precise paragraph: head to
body ratio, hair shape and highlight, eyes and catchlights, cheeks, each garment colour, shoes. State facing three
ways (label, which parts point where, forward/back). Write `recap` once and reuse it verbatim in every prompt.

## 2. Master still: one approved front view

`$SF/generate2dsprite/scripts/master_still.py generate --spec spec.json --takes 2 --output-dir <new>` with
`"finish":"pixel"`, `"facing":"front"`. Look at `takes.png`, pick by identity, nothing touching an edge, no text.
Fix a near miss with `master_still.py edit` (one change, "Reproduce the FIRST image exactly"), never a re-roll.
`approve` writes `master.png` on pure magenta. Do not ask the model for a pixel grid size ("32x32" is ignored); ask
for "crisp chunky pixels, limited palette, strong dark outline, 3-tone cel shading, no gradients, no blur".

## 3. Walk strips: one image per direction, master as the reference

One generation per direction (down, right, up; left is the mirror of right unless the design is asymmetric in a way
that matters, then generate it). `route_media.py image --prompt-file p.txt --reference master.png --size 1774x887`
(2:1 gives four roomy quarters). Prompt, in order: one image at 2:1; the reference role ("FIRST image is the identity
and style reference, same size and outline"); the style line; facing stated three ways; exactly FOUR poses, each in
its own quarter on one ground line: contact (foot A forward, body lowest), passing (legs together, highest), contact
(foot B forward), passing; "identical head, hair, colours in all poses; only legs, arms and a 1-2 px bob change";
opaque pixels only; text bans; flat magenta key. Four poses is a deliberate Earthbound-style sparse walk
(`--intentional-low-frame-count`); plan 8 for a smoother look. Pilot one direction before the rest.

## 4. Slice, scale, grid

Never force the model's output onto a grid: `pixel_reduce.py` refuses it ("no clean grid", score ~0.01), as it does for
every model image. Instead:

```
generate2dsprite.py process --input strip.png --target asset --mode walk --rows 1 --cols 4 \
  --grid-rounding nearest --intentional-low-frame-count --cell-size 64 --resampler lanczos \
  --anchor-mode feet --align feet --write-scale-profile prof.json --output-dir <new>
```

Later directions add `--scale-profile prof.json --profile-override` so every row has the hero's height. The step
keys and loops: reorder so frame 0 is neutral and frames 1 and 3 are the two steps. Mirror the left row (nearest, no
resample).

## 5. Palette and outline

`palette_tool.py build --input <all 16 frames> --colors 28 --reserve '#1a0f14'` (one near-black outline reserved), then
`palette_tool.py apply` (binary alpha, nearest colour in OKLab). One palette for the whole hero, in every frame and
every later gear layer ([pixel-standards](../gm-sprite-animation/references/pixel-standards.md): same palette, one
pixel scale, hard bands, clusters not orphans). Lanczos leaves 1 px edge pixels in mixed colours (`pixel_qa.py
--outline` failed 159 gaps): recolour every visible pixel that touches transparency to the reserved outline colour, then
`pixel_qa.py` passes. The 64 px downscale softens small features: look at eyes and
catchlights in the 4x zoom, and if they died, edit the master with a bigger-eyes change before re-slicing.

## 6. Animate and place

Frame timing: 8 fps for a 4-pose walk (about 120 ms a pose; [timing.md](../gm-sprite-animation/references/timing.md)), whole-pixel
movement, one foot down, speed about stride-matched (56 px/s for a 28 px cycle). Place the sheet in the scene by the
foot anchor, never a fractional scale; scale the finished frame by integers with nearest. A scene is one generated
image at 16:9, box-downscaled to 320x180 or 384x216, palette-locked with the same two tools (the scene's own
palette, 40 colours); keep the walkable floor empty in the prompt. Render frames to `~/.cache`, encode with
`systemd-run --user --scope --slice=ogm-heavy.slice nice -n 10 ffmpeg` (H.264 yuv420p +faststart MP4 for the phone;
a nearest-scaled GIF beside it).

## 7. Verify (gm-verify)

Look, then measure. View at 1x and 4x nearest on a contrasting ground: head identical in all frames, legs do not
cross wrong, feet planted, no fringe pixels, no mixed pixel sizes, outline weight even. Then
`$SF/codeart2d/scripts/pixel_qa.py` (grid, orphans, palette, onion seam) and `generate2dsprite/scripts/sheet_qc.py
frames` for identity residual and baselines (advisory). Look at three frames of the clip at phone size. Reject and fix
inside the budget, or say so in the report.

## 8. Record

`sheet.json` (cell, rows, frames, fps, foot anchor, frame order, mirrored rows), `metadata.json` marking every file
`ai_generated: true` with route, number of generations, prompts. The generated art is a review option and design
reference until the creator approves it ([gm-sprite-forge](../gm-sprite-forge/SKILL.md): a generated image is not the
production sprite of a pack-clone game).

For a frame or sheet a game adopts, write its receipt from the approved master and register it:
`gm sprite-forge receipt <game-path> --master master.json --action <step> --out receipt.json`, then
`gm assets register <game-path> --receipt receipt.json`. The receipt hashes the finished file and ties it to the
approved master; master references are named by the library card with the same digest, and one with no card leaves
the receipt unresolved. Chain each later crop, recolour or sheet with `--parent receipt.json --action <step>`.

This skill's tools, preferred first: [external-resources.md § Sprites and animation](../gm-core/references/external-resources.md#sprites-and-animation).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools).
