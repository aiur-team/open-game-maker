---
name: gm-design-pixelart
description: Load to make a new pixel-art character sprite sheet (4-direction walk) from words or a style master with image generation - a hero, NPC or creature that needs a true-pixel, grid-exact sheet, not a mock. Style master plus CC0 pose-mannequin card as two references, a high-multiple virtual block grid, lossless extraction, auto-mirroring and a pilot gate. Not for cloning pack sprites (gm-sprite-forge) or scenes (gm-image-mock).
---

# Design pixel art with a mannequin card

Method adapted from **nb3-pixel-character-craft** by Cayden (third party; CC0 art, MIT code; see
[PROVENANCE.md](PROVENANCE.md)). A generation model cannot count pixels, but it can paint over a coarse
grid it is shown. So the model never draws the final sprite: it restyles a pose card, and code recovers the
exact pixels. Pixel craft laws stay in [gm-pixel-art](../gm-pixel-art/SKILL.md); packs still come first
([gm-assets](../gm-assets/SKILL.md)). This lane is `lane:creative`: its output is a review option and a design
direction, labelled AI-generated.

## Inputs and refs

| Ref | What | Where |
|---|---|---|
| Image 1, style master | a pixel character that has the craft you want (block size, 1px colored outline, 4-tone shading) | `assets/starters/*.png`, or an approved sprite of the game |
| Image 1 for a pose call | the locked `ref1` of your character (made from the style master and your text) | your output folder |
| Image 2, pose card | greyscale CC0 2-bone IK mannequin on `#FF00FF`, 8 walk frames in a 2x4 grid | `assets/mannequins/studio_64/topdown4/cards/ref2_walk_<S|E|N>_3x2.png` |

The CC0 starters and mannequins are registered as pack `nb3-pixel-character-craft` (rights include
`style-reference`), so the broker accepts them as the 2 pack refs. Use a style master for craft only and restyle
from a TEXT description; do not attach the game's own sprites unless the creator wants them as the target.

## Laws

1. **Virtual block grid, at least 10x.** The card is `192x128` blocks scaled 8x to 1536x1024 (3:2, what our Codex route renders;
   the original skill used 4:3 at 2K, 12.8x; our route gives 8x, below the 10x law, hence the leak numbers below;
   keep the character 56 blocks tall and say the block count in the prompt: the card shows that grid,
   [why](../gm-sprite-animation/references/pixel-standards.md#a-pixel-grid-in-the-prompt)). Never ask for a small sprite at 1x.
2. **Lossless extraction, never resize.** `extract_nb3_strip.py --layout 2x4` searches the grid phase per slot
   (10x10 offsets), takes the median of a 3x3 core per block, flood-fills the magenta key, trims fringes and maps
   each frame onto the cell by its grid position (no shear, feet planted).
3. **Head-axis lock.** Start without it (natural 1-2 px bob). With a big textured hair mass the head "boils" between
   frames: run `assemble_sheet.py --lock-head` and compare `maxHeadPixelBoilPct` (bake-off: 67% to 5.5% on a blonde
   hero, no chicken-head at 56 px). Keep `maxNeckShearPx` at 2 or less.
4. **Auto-mirror.** Generate S, E, N; W is E flipped (`assemble_sheet.py --perspective topdown4`). Three calls, not four.
5. **Face budget at this size** (56 blocks): big dark eyes with one white catchlight pixel, cheek blush, no mouth
   line, no eyebrows. Back view: say `BACK VIEW ONLY, ZERO eyes or face`.
6. **propScope none.** Draw only the body and its clothes. No ground shadow, floor, furniture, props, text, grid lines.
7. **Pilot gate.** Make `ref1`, look at it; then ONE direction (S), extract, look at the strip; only then E and N.
   A bad pilot is a prompt problem, not a reason to batch.
8. **Budget.** ref1 1 + pilot 1 + E 1 + N 1 = 4 calls, plus retries. Each call is one Codex image generation.

## Steps

Work from your output folder, e.g. `<out>/{raw,strips,sheet}`; never write into this skill.

1. **ref1.** Prompt: "Redesign the pixel-art character in Image 1 into a brand-new character, keeping its exact pixel
   craft ...", then the character in words (hair, eyes, outfit colours, proportions), the face budget, flat magenta
   key, no shadow/AA/text. Aspect 1:1.
   `python3 ../gm-image-mock/scripts/request-mock.py --prompt-file p.txt --out <out>/raw --aspect 1:1 --ref <style master> --ref <second CC0 pack ref>`
   (the broker needs 2+ pack refs with `style-reference`; how many it takes: `gm-image-mock`).
2. **Pose call.** `--aspect 3:2`, refs in this order: `ref1` (Image 1), the card from the pack copy
   `assets-local/packs/nb3-pixel-character-craft/2026-12-13/extracted/mannequins_3x2/ref2_walk_<S|E|N>_3x2.png` (Image 2),
   one CC0 starter (Image 3, "pixel craft sample only, do not copy its design"). The broker needs 2+ pack refs: the
   card and the starter are them; `ref1` lives under `assets-local/review/`. The prompt states: "dress ALL 8
   mannequin poses (2 rows x 4 columns, frames 1-4 top, 5-8 bottom, opposite stride) as the character of Image 1; keep
   every block, limb angle and foot placement of Image 2; match its 192x128 block grid; every block a crisp square, exactly
   8x8 real pixels; frames inside their slots with magenta between; silver = right limb, slate = left; same identity in
   all 8 frames; face budget; propScope none". **Also state: Image 2 is only a pose guide, every grey pixel is repainted
   in the character's colours, including the far-side arm and leg and shoe** (first pilot left slate-grey limbs
   and a grey shoe on the far side). Back view: `BACK VIEW ONLY` and drop eye and cheek words.
3. **Extract.** `python3 scripts/extract_nb3_strip.py --input <raw> --archetype studio_64_3x2 --layout 2x4 --output <out>/strips/hero_S_2x4.png`
   (needs Pillow and numpy: `~/.local/share/ogm/forge-venv/bin/python`). Read `leak_pct` (the model rarely hits the 8x grid exactly: bake-off 4-13%; above 15% regenerate; `--grid-w N` samples the grid it really drew) and look at the strip.
4. **Assemble.** `scripts/assemble_sheet.py --perspective topdown4 --archetype studio_64_3x2 --input-dir <out>/strips --prefix hero --output <out>/sheet/hero_walk.png --emit-meta`
   (rows S, E, N, W), then `scripts/ground_lock.py <sheet> <out>` to plant every frame's lowest row on the foot anchor
   (QC flagged 1 px floating feet on E and W). Read the Gait QC: `floatingFootRows`, `maxBobSpanPx`, `maxNeckShearPx`, `maxHeadPixelBoilPct`.
5. **Look** ([gm-verify](../gm-verify/SKILL.md)): zoom the sheet 4x nearest, check one head per direction, legs
   not crossing wrong, no mixed pixel sizes. Reject what fails; do not patch it by hand.
6. **Record** `metadata.json`: `ai_generated: true`, skill, model (the broker reports `codex:<model>/<effort>` native image_gen; no
   Nano Banana here), generation count, prompts.

## Mode A and B (our path)

Original "Mode A" (an image tool in the agent) is `request-mock.py` -> mock broker -> Codex image generation.
"Mode B" (user saves downloads by hand) is not needed. If the broker is down, stop and tell the Executor.

## Failure table

| Symptom | Cause | Fix |
|---|---|---|
| fine detail / mixels | model copied `ref1` detail | state block count, "coarse chunky blocks", lower the character's detail |
| frames merged or cut by slot | accessory crosses a slot | wider magenta gap in prompt |
| eyes on the back view | `ref1` face copied | the `BACK VIEW ONLY` line, drop front adjectives |
| head swaps between frames | identity drift | `ref1` first, then pose call; `--lock-head` for 1 px boil |
| feet float | frames shifted by head top | extractor maps by grid; do not re-align by head |
| magenta fringe on pink clothes | key collision | avoid pure magenta in the design |

Start with the preferred tools for [sprites and animation](../gm-core/references/external-resources.md#sprites-and-animation).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools).
