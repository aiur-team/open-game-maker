# Pixel standards

What makes a sprite read as clean pixel art, and how to check each point. The game's own pack overrides any general
rule here: its measured values are in its pack doc (Open-Games `docs/packs/<pack>.md`), and a clone matches them
even where general advice differs.

| Standard | Fault it prevents | Check |
|---|---|---|
| One pixel scale in a view | mixels: a 2x2-pixel sword on a 1x character, a sprite scaled by 1.5 | `pixel_qa.py --detect-grid` (integer period, uniform blocks); look at 1x |
| Integer zoom, nearest filtering, no mipmaps, camera snapped to whole pixels | blur, shimmer, uneven pixel widths | engine texture settings; a 4x capture where every pixel is a square of one colour |
| Light from one direction across all sprites | pillow shading (dark rim, light centre, follows the outline) | squint test; match the pack's measured light direction |
| Hue-shifted ramps: shadows shift hue, not only value; no pure-black shadows inside a form | grey, muddy shading | compare the ramp with the pack's (`spritemetrics.palette`) |
| Hard shade bands, 2-4 per material, clear lines where materials meet | fuzz (finish B scored 1 % hard steps vs the pack's 13-52 %) | `spritemetrics.crispness`; creator preference `pixel-finish` |
| Clusters, not orphans: single stray pixels only where they mean something (an eye, a glint) | noise, boiling between frames | `pixel_qa.py` review sheet at 1x; frame-to-frame flicker in the MP4 |
| Lines with steady run lengths (4-3-2-1, not 3-1-2) | jaggies | zoomed look at outlines and long edges |
| Band edges staggered, not stacked side by side along the outline | banding | zoomed look |
| Outline and alpha as the pack does it | off-style edges | the pack doc's measured outline and alpha (for example a darkened local rim with no black line, binary alpha on small cells) |
| Silhouette readable at 1x at game size | detail that vanishes on a phone | 1x capture at phone size; a flat-black silhouette still says what it is and which way it faces |
| Animation moves whole pixels, every frame | sub-pixel crawl, jitter | `sheet_qc.py frames` drift and baseline; onion row |
| Same palette in every frame and every gear layer | colour pops, layers that look pasted on | `pixel_qa.py --palette`; `matching-parts.md` in `gm-asset-variants` |

## Generated art needs a pixel pass

An image model draws soft, off-grid pixels. Before any check, bring a generated still to the game grid and palette:
[From a generated image to the game grid](../../gm-pixel-art/references/plan-and-spec.md#from-a-generated-image-to-the-game-grid).

## A pixel grid in the prompt

A model cannot count pixels, so a size in words alone ("32x32") is ignored. Name a grid or a block count only when an
attached image shows that grid: the pose card in [new-character.md](new-character.md#the-other-method-a-pose-card), or 4x nearest crops of the pack. With no such
image, ask for the look instead: "crisp chunky pixels, limited palette, no gradients, no blur".

## Sources

- Glossary of the faults above (doubles, jaggies, banding, pillow shading, over-anti-aliasing, sel-out, hue shifting):
  [pixelart.school, Pixel Art Terms](https://pixelart.school/learn/pixel-art-terms).
- Mixels and nearest scaling: [Pixel Art Workshop, jaggies and mixels](https://pixelartworkshop.com/guides/troubleshoot-jaggies-mixels-pixel-art-basics).
- Atlas padding, extrude and nearest filtering: [Sprite Sheet Padding](https://spritesheetgenerator.online/guides/sprite-sheet-packing-padding).
- The creator's crisp-finish verdict and the measured pack crispness: #1338, `preferences/pixel-finish.json`.
