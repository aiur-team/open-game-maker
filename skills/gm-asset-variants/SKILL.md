---
name: gm-asset-variants
description: Load when a scene needs an asset the library has nearly but not exactly (a recolour, a character holding a prop, a taller or shorter piece, a combined prop, an enemy palette), or when the creator asks to make a variation, remix or update an existing model, sprite, sound or texture. Makes the variant from a clone, never from or over the original, records its sources, and checks it by eye. Also holds the generation rules every Sprite Forge tool follows.
---

# Asset variants

Making a variation of an existing asset is a normal build step, not a workaround. It is tier 3 in gm-core's asset
order: try installed packs and mirrors first, then vary a selected source before making anything from scratch. Before a new asset set, biome dressing or generator, run `gm context`: vary or extend what earlier tickets got approved.

## Hard rules

- Never delete, edit, overwrite or re-save an original. Library files and every locked source are read-only.
- A variant is a new file made from a clone. It never sits in place of its source, and a variant name is never reused.
- Every variant records what it was made from (`derived_from` and its provenance receipt in `assets.lock.json`), so it
  can be traced and rebuilt. `gm assets variant` pins each source, prop and `--reference` card and names its operations.
- A variant keeps its sources' rights. `gm assets register` refuses sources whose rights forbid redistribution; check
  `gm assets why <id>` before you start. If it
  refuses, use the original as it is ([owned assets](https://github.com/its-everdred/open-game-maker/blob/main/preferences/owned-assets-private-use.json)) rather than raising a licence question.
- Variant work runs locally. A source asset reaches a cloud service only as an image-generation reference (Generation).
- An added part must look like the pack made it: find an existing part first, and build one only by
  [matching-parts.md](references/matching-parts.md).

## The loop

1. **Look first.** `gm assets search` and `gm assets info` for something close. A variant is justified when the closest
   asset is near but wrong: the wrong colour family, missing a held prop, the wrong height, or too repetitive in bulk.
2. **Lock the sources.** `gm assets use <id>` for the model and every prop (the first `use` in a game also needs
   `--family` and `--pov`), so each is sha-checked before it is read.
3. **Pick the cheapest operation:**

   | Operation | How | When |
   |---|---|---|
   | tint at runtime | one colour per instance in the material | the only change is colour; no file needed |
   | recolour | `gm assets variant <id> --name <slug> --recolour <material>=#rrggbb` | a palette shift that ships as its own model |
   | prop on a joint | `gm assets variant <id> --name <slug> --prop <prop-id>@<joint>` | a character holding a sword, a hat on a head |
   | stack, combine, mirror | a local script on a clone, then `gm assets register <path> --made-by-agent --from <id>` | new heights, merged parts, cheap asymmetry |
   | audio | trim, loop or pitch a copy, then register it with `--from` | SFX families |
   | 2D sprite palette | `palette_tool.py variants` on a copy, `gm sprite-forge receipt <path> --source <id> --action recolour --out r.json`, then `gm assets register <path> --receipt r.json` | enemy families, team colours |

4. **Make one variant per command.** `gm assets variant` clones the locked glb, multiplies each named material's base
   colour by the sRGB hex (`*` means every material), parents each prop at a rig joint (the pack doc names
   its hand joints) or at an attach slot the card lists, and registers the result as
   `t3:<game>/model/variants/<slug>`. An unknown material, slot or joint is refused with the list of names the model has.
5. **Keep the set one world.** Write the set's style once (era, palette, materials, wear, level of detail) and judge
   every variant against those words, not against the model it started from. When two candidates could serve, put
   them in one `gm assets sheet` lineup under the same light, pick by looking, and record one line saying why.
6. **Check by eye.** Place the variant beside its source in the game, capture with `gm run --frames 0,2,5` and make
   the sheet with `gm shot --sheet shots/`. Look for floating props, a prop at the wrong scale for the hand, seams,
   colours that left the palette, and (sprites) a palette swap that broke the shade ramp. Fix the worst problem and
   make a new variant under a new name. Never ship one you have not looked at (gm-verify). A crop, frame or contact
   sheet cut from a variant chains its receipt: `gm sprite-forge receipt <path> --parent r.json --action crop`.
7. **Report.** One line per batch: how many variants, from which sources, by which operations, and what did not come out clean.

## Pack-matching bake-off

For a confirmed gap, [compare a clone, a pack model rendered as a sprite, and a brokered image mock](references/pack-matching.md#pack-matching-bake-off).
Score all three beside untouched originals at game scale and put them on one private review card.

## Generation (every Sprite Forge tool follows this)

The generation rules (authorised, broker only, `style-reference` pack refs, AI metadata, no keys, fal or spend) are
owned by `gm-image-mock` (Generation); they win over the vendored Sprite Forge text, including its "a configured key is
the owner's consent". For Sprite Forge specifically: write the prompt with `master_still.py prompt`, send it through the
broker, then hand the image to the processing tools (`master_still.py pad|approve`, `assemble_frames.py`,
`scale_frames.py`, `sheet_qc.py`, `palette_tool.py`, `export_engine.py`); never `route_media.py`, `master_still.py
generate|edit` or `sprite_set.py run`. Video is never generated: on a clip the creator supplies, `video2dsprite` runs
its one-clip pipeline without step 3 (Generate).

Sprite Forge tools (`generate2dsprite`, `generate2dmap`, `generate2dmedia`, `video2dsprite`) live under
`.claude/skills/vendor/sprite-forge/<skill>/`; run them with `gm py --` where they say
`python`. Which one to use for a 2D sprite or animation is in `gm-sprite-animation`; stacking and 3D-to-2D in
`gm-sprite-forge`. Model-kit pitfalls (shared colour maps, joints, merged materials): [gotchas.md](references/gotchas.md).

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § Character and item skins](../gm-core/references/external-resources.md#character-and-item-skins).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm sprite-forge receipt`, `gm assets info`, `gm assets register`, `gm assets search`, `gm assets sheet`, `gm assets use`, `gm assets variant`, `gm assets why`, `gm context`, `gm py`, `gm run`, `gm shot`.
