# Pack-matching assets

## Check the pack before making a piece

Write the physical need first: footprint, height, joints or edges it has to meet, and the camera it will be seen from.
Inventory the game's selected pack and permitted siblings before proposing new art. Search one name or synonym at a
time (for a cliff, try `cliff`, `rock`, `ledge`, `slope`, and `wall`), then browse each whole pack without keywords
to catch missing tags. For example, `gm assets search wall --pack kenney-modular-cave-kit --limit 50` finds likely
matches. `gm assets search --pack kenney-modular-cave-kit --limit 50` starts the inventory. Follow the next-page
offset until the last page. Use `gm assets info <id>` to check card facts and rights, and `gm assets sheet <id...>`
or local renders to inspect the nearest fits. Check file-only rows against the pack inventory too. If the catalogue
is stale or a pack could not be read, verify its local cards and inventory before calling the piece missing.
Inventory within the game's asset scope even when its allowlist contains a smaller selection. Apply the allowlist
when choosing sources to use in the game.

Record the need, pack IDs, searches, originals inspected, and what each could serve in the workpad. Use an existing
piece or the pack's assembler whenever it fits. A decision to make a piece names the missing footprint, shape or
connection and why the closest originals can't fill it. Compare approaches in the [bake-off](#pack-matching-bake-off).

## Pack-matching bake-off

Start with [the pack inventory](#check-the-pack-before-making-a-piece). For one confirmed gap,
write one brief with the piece's footprint, required joins and role in the game. Keep those fixed across three
approaches:

1. **Clone and vary.** Transform or combine a copy of a permitted original. Keep its material and atlas treatment,
   record the source IDs, and check geometry and scale. For GLBs, also run
   `style-check.py --standalone <part.glb> <source.glb>...` when comparing standalone meshes.
2. **Render a pack model to a sprite.** Use [gm-sprite-forge](../../gm-sprite-forge/SKILL.md) and its calibrated
   [render commands](../../gm-sprite-forge/references/pipeline-commands.md). Use the same footprint, light and camera.
   Record the render and downsample settings. If the game needs 3D geometry for rotation or collision, show the sprite
   as a comparison and record that limitation.
3. **Mock from pack references.** Follow [gm-image-mock](../../gm-image-mock/SKILL.md). Run `request-mock.py` through the
   broker with two or more rights-cleared originals that show the relevant surfaces. Request an isolated piece with the
   same orientation and scale cues. Keep the image's receipt, source refs and AI provenance. Use `--bakeoff off` for
   this comparison unless a paid comparison has been separately authorized. This arm is a visual concept.

Capture candidates and untouched originals on transparent PNG canvases of the same dimensions. Keep the camera, light
and pixels per game unit fixed. Align the bases on the same ground line and exclude labels, backdrops and cast shadows
from the scoring images. Choose originals with comparable sizes and functions. If an image mock needs extraction or
resizing, keep its receipt and record those steps.

```sh
gm py -- .claude/skills/vendor/anymachine/scripts/style-check.py --render --json candidate.png original-a.png original-b.png
```

Run this from the game workspace. In the core checkout, use `skills/vendor/anymachine/scripts/style-check.py`.

Report the palette, outline, texture density, shading bands and silhouette scores for each arm. The checker flags
flat or untextured surfaces. Inspect the sheet at play scale as well, including whether the face and its join look
right in context. Rework failed candidates and keep failures visible in the comparison. If an arm cannot run, give the
specific blocker. Keep the gap open until all three have evidence.

Put the three candidates beside the same untouched originals on one private review card. Show their footprint and
joins at game scale, with the method, provenance, cost and verdict for each. Record why the recommended arm fits the
pack and which game constraints still need checking. After the style check and rights review, register the chosen
derivative before referencing it in the game. Then run the game's normal checks.
