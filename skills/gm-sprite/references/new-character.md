# A new pixel character with a walk cycle

For a hero, NPC or mob in four directions that no pack has: a pack sheet, a variant or a clone always beats generating
(`gm-assets` first). Cloning a pack sprite or rendering a 3D model is `gm-sprite-forge`. Two methods make one:

| Method | Take it |
|---|---|
| **Strips from an approved master** (steps 1-8) | by default: the creator picked it over the pose card in the one comparison so far, on one game's art style |
| [Pose card](#the-other-method-a-pose-card) | the walk must sit on an exact pixel grid, or the strips keep drifting between poses |

Tool paths below are under `.claude/skills/vendor/sprite-forge/` (`$SF`); run them with
`~/.local/share/ogm/forge-venv/bin/python -I` on the host or `gm py --`. Every image goes through the broker,
[gm-image-mock](../../gm-image-mock/SKILL.md)'s `request-mock.py`, which checks rights and references. It needs two pack
references on every call: with no pack art to match, attach the two CC0 starter cards of the pack
`nb3-pixel-character-craft` and say "pixel craft sample only, do not copy its design". Before another pack card goes
along, run `gm sprite-forge handoff <card-id>... --route mock-broker` and send nothing it refuses.

Each image generation is about 3 minutes and counts against Codex; plan the count first (master 1-2, one strip per
direction, scene 1-2, 2 spare). Run independent generations as background commands and block on `until [ -f out ]`.

## 1. Spec (words are the authority)

Write the plan before pixels ([gm-pixel-art](../../gm-pixel-art/SKILL.md) plan-and-spec): size (cell 64x64, body
48-64 px, foot anchor), directions, frames, palette budget, camera. Identity as a long precise paragraph: head to
body ratio, hair shape and highlight, eyes and catchlights, cheeks, each garment colour, shoes. State facing three
ways (label, which parts point where, forward/back). Write `recap` once and reuse it verbatim in every prompt.

## 2. Master still: one approved front view

1. `$SF/generate2dsprite/scripts/master_still.py prompt --spec spec.json --output-dir <run>` with `"finish":"pixel"`,
   `"facing":"front"` writes `<run>/prompt.txt`. Add one line that gives the attached starters their role.
2. Send it twice, each under a name never used before (a reused name returns the old answer):
   `python3 .claude/skills/gm-image-mock/scripts/request-mock.py --prompt-file <run>/prompt.txt --out <out>/takes --name <hero>-take-1 --aspect 1:1 --ref <starter 1> --ref <starter 2>`.
3. Pick by identity, nothing touching an edge, no text. Fix a near miss with one more call, never a re-roll: the take as
   the first `--ref`, "Reproduce the FIRST image exactly. THE ONLY CHANGE: ...".
4. `master_still.py approve --run <run> --still <take> --route broker --output-dir <new>` writes `master.png` on pure
   magenta, and `master.json`.

Do not ask the model for a pixel grid size ([why](pixel-standards.md#a-pixel-grid-in-the-prompt)); ask
for "crisp chunky pixels, limited palette, strong dark outline, 3-tone cel shading, no gradients, no blur".

## 3. Walk strips: one image per direction, master as the reference

One generation per direction (down, right, up; left is the mirror of right unless the design is asymmetric in a way
that matters, then generate it). `request-mock.py --prompt-file p.txt --out <out>/strips --name <hero>-walk-right --aspect 3:2
--ref master.png --ref <starter 1> --ref <starter 2>` (1536x1024: four quarters of 384 px). Prompt, in order: one image
at 3:2; the reference roles ("FIRST image is the identity and style reference, same size and outline", the starters as
craft samples); the style line; facing stated three ways; exactly FOUR poses, each in
its own quarter on one ground line: contact (foot A forward, body lowest), passing (legs together, highest), contact
(foot B forward), passing; "identical head, hair, colours in all poses; only legs, arms and a 1-2 px bob change";
opaque pixels only; text bans; flat magenta key. Four poses is a deliberate Earthbound-style sparse walk
(`--intentional-low-frame-count`); plan 8 for a smoother look. Pilot one direction before the rest.

## 4. Slice, scale, grid

These strips have no clean grid, so take route 2 of
[From a generated image to the game grid](../../gm-pixel-art/references/plan-and-spec.md#from-a-generated-image-to-the-game-grid):

```
generate2dsprite.py process --input strip.png --target asset --mode walk --rows 1 --cols 4 \
  --grid-rounding nearest --intentional-low-frame-count --cell-size 64 --resampler lanczos \
  --anchor-mode feet --align feet --write-scale-profile prof.json --output-dir <new>
```

`process` fits every frame to one height, which flattens the body's bob; use `preserve` or `registered` with
`--anchor-px` when the bob matters. Later directions add `--scale-profile prof.json --profile-override` so every row has
the hero's height. The step keys and loops: reorder so frame 0 is neutral and frames 1 and 3 are the two steps. Mirror
the left row (nearest, no resample).

## 5. Palette and outline

`palette_tool.py build --input <all 16 frames> --colors 28 --reserve '#1a0f14'` (one near-black outline reserved), then
`palette_tool.py apply` (binary alpha, nearest colour in OKLab). One palette for the whole hero, in every frame and
every later gear layer ([pixel-standards](pixel-standards.md): same palette, one
pixel scale, hard bands, clusters not orphans). Lanczos leaves 1 px edge pixels in mixed colours (`pixel_qa.py
--outline` failed 159 gaps): recolour every visible pixel that touches transparency to the reserved outline colour, then
`pixel_qa.py` passes. The 64 px downscale softens small features: look at eyes and
catchlights in the 4x zoom, and if they died, edit the master with a bigger-eyes change before re-slicing.

## 6. Animate and place

Frame timing: 8 fps for a 4-pose walk (about 120 ms a pose; [timing.md](timing.md)), whole-pixel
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
reference until the creator approves it ([gm-sprite-forge](../../gm-sprite-forge/SKILL.md): a generated image is not the
production sprite of a pack-clone game).

For a frame or sheet a game adopts, write its receipt from the approved master and register it:
`gm sprite-forge receipt <game-path> --master master.json --action <step> --out receipt.json`, then
`gm assets register <game-path> --receipt receipt.json`. The receipt hashes the finished file and ties it to the
approved master; master references are named by the library card with the same digest, and one with no card leaves
the receipt unresolved. Chain each later crop, recolour or sheet with `--parent receipt.json --action <step>`.

## The other method: a pose card

A model cannot count pixels, but it can paint over a coarse grid it is shown: it restyles a CC0 pose mannequin, and
code recovers the exact pixels. Method and scripts adapted from **nb3-pixel-character-craft** by Cayden (CC0 art, MIT
code; [provenance](../third_party/nb3-pixel-character-craft/PROVENANCE.md),
[licence](../third_party/nb3-pixel-character-craft/LICENSE)). Steps 1, 7 and 8 above hold here too. It costs four calls
plus retries: the character, then the walk facing S, E and N; W is E mirrored.

1. **The character (`ref1`)**, 1:1, from a style master (`assets/pose-card/starters/*.png` or an approved sprite) and
   one more pack reference: "Redesign the pixel-art character in Image 1 into a brand-new character, keeping its exact
   pixel craft", then the character in words, big dark eyes with one white catchlight, no mouth line or eyebrows, flat
   magenta key, no shadow, anti-aliasing or text. Restyle from the words; attach the game's own sprites only when the
   creator wants them as the target.
2. **The walk**, `--aspect 3:2`, references in this order: `ref1`; the pose card from the pack copy
   `assets-local/packs/nb3-pixel-character-craft/2026-12-13/extracted/mannequins_3x2/ref2_walk_<S|E|N>_3x2.png`; one
   starter as craft sample. The card is 192x128 blocks at 8x; say that block count, because the card shows the grid
   ([why](pixel-standards.md#a-pixel-grid-in-the-prompt)). Prompt: "dress ALL 8 mannequin poses (2 rows x 4 columns,
   frames 1-4 top, 5-8 bottom, opposite stride) as the character of Image 1; keep every block, limb angle and foot
   placement of Image 2; match its 192x128 block grid; every block a crisp square, exactly 8x8 real pixels; frames
   inside their slots with magenta between; silver = right limb, slate = left; same identity in all 8 frames; only the
   body and its clothes". Add that Image 2 is only a pose guide and every grey pixel is repainted, the far arm, leg and
   shoe included (the first pilot left them grey). Facing N: `BACK VIEW ONLY, ZERO eyes or face`.
3. **Pilot S alone**, extract it and look; only then E and N. A bad pilot is a prompt problem, not a reason to batch.
4. **Extract** (scripts in this skill's `scripts/pose-card/`; never resize):
   `extract_nb3_strip.py --input <raw> --archetype studio_64_3x2 --layout 2x4 --output <out>/strips/hero_S_2x4.png`.
   `leak_pct` is usually 4-13 % on our route; above 15 % generate again, or sample the grid it drew with `--grid-w N`.
5. **Assemble**: `assemble_sheet.py --perspective topdown4 --archetype studio_64_3x2 --input-dir <out>/strips --prefix
   hero --output <out>/sheet/hero_walk.png --emit-meta`, then `ground_lock.py <sheet> <out>` to plant every frame's
   lowest row. Read `floatingFootRows`, `maxBobSpanPx`, `maxNeckShearPx` (at most 2) and `maxHeadPixelBoilPct`; when
   a big textured hair mass boils, add `--lock-head` (67 % to 5.5 % in the comparison).

| Symptom | Fix |
|---|---|
| fine detail, mixed pixel sizes | state the block count, "coarse chunky blocks", a simpler character |
| frames merged or cut by a slot | a wider magenta gap in the prompt |
| eyes on the back view | the `BACK VIEW ONLY` line, and no front-view words |
| the head changes between frames | `ref1` first, then the pose call; `--lock-head` for a 1 px boil |
| magenta fringe on pink clothes | no pure magenta in the design |
