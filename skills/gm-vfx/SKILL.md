---
name: gm-vfx
description: Load when a game needs a visual effect - a hit spark, slash, explosion, spell, pickup burst, status aura, fire or torch, ambient motes, a damage or low-health screen effect, post-processing - or when a creator note says effects look weak, muddy, noisy or wrong. Picks the effect source (pixelfx library, Effekseer, HD-2D particles, Fx3d), sets the look, caps and verification. Frame-rate rules are gm-performance.
---

# Visual effects

Effects come from the SDK's four effect systems, never from a particle system written in the game. Pick the source
first, take the game's palette and pixel size, cap it, warm it, and prove it frame by frame. Hit-feedback timing (how
many frames of hit-stop, flash and shake per tier) is gm-game-feel; frame budgets, quality tiers, pooling and warm-up
are gm-performance; this skill is what the effect is and how it looks.

## Pick the source

| Need | Source | How |
|---|---|---|
| Pixel-art one-shots and loops: hits, slashes, explosions, pickups, status, spells, weather, UI pops | pixelfx library in `@gm/sdk/fx` (232 effects, 21 families) | find it with `fx-sheet.mjs --list`, bake frames with `renderEffect`, play as a sprite sheet |
| An authored effect at one place, in either engine: campfire, torch, cast, aura on a weapon | Effekseer via `@gm/sdk/vfx` | [references/effekseer.md](references/effekseer.md) |
| Ambient air: leaves, motes, embers, wind | `@gm/sdk/hd2d` particles (presets `forest-leaves`, `forest-motes`, `soft-motes`, `campfire-embers`) | gm-hd2d |
| three.js world puffs, sparks, flashes, dirt, rings, cracks, scorch decals | `Fx3d` in `@gm/sdk/fx` (one InstancedMesh per kind) | plan particles and `reserve(n)` impact sets before `build()` |
| Weather and water: rain, snow, fog, a wet street, reflections | rain and its splashes from pixelfx; xprite-phase for weather over a whole scene; water that mirrors what stands beside it from gm-pixel-art's living-water page; Wet Pixels only in Godot | `gm skills search rain --engine browser` |
| A burst Phaser's own emitter does well (bullet casings, coins) | Phaser 4 `ParticleEmitter`, one per effect, reused | cap with `maxAliveParticles`, never `maxParticles` ([below](#caps)) |

Search tools too: `gm assets search <effect words> --kind tool --use all` finds catalogued libraries and techniques
(weather, dissolve, palette-preserving light) to use or port before you write one.

Nothing fits? Clone the closest pixelfx effect or Effekseer starter into a variant (gm-asset-variants: clone, never
edit originals) before you author from scratch. A new 2D effect sheet from Sprite Forge follows gm-asset-variants'
generation rules. Never build an effect from a paid pack's textures.

## pixelfx in a game

From the game directory (it imports the game's own `@gm/sdk`):

```sh
node .claude/skills/gm-vfx/scripts/fx-sheet.mjs --list hit spark          # names, size, length, description
node .claude/skills/gm-vfx/scripts/fx-sheet.mjs impacts/hit-spark impacts/crit-hit melee/sword-slash \
  --palette '#3a1408,#a8320c,#f07818,#ffc040,#fff0c0' --frames 8 --out shots/fx/options.png
```

Open the sheet and pick by looking (one row per effect, frames left to right). In the game, bake each effect once
during loading and play it as a sprite animation:

```ts
import { loadEffect, renderEffect, toPhaserTexture } from '@gm/sdk/fx';
const spark = renderEffect(await loadEffect('impacts/hit-spark'), { seed: 7, palette: GAME_PALETTE });
const key = toPhaserTexture(scene, 'fx-hit-spark', spark); // one sheet, frames left to right
scene.anims.create({ key, frames: scene.anims.generateFrameNumbers(key), frameRate: spark.fps, repeat: spark.loop ? -1 : 0 });
```

Bake two or three seeds of the busiest effects and pick one per play, so repeats differ. In three.js, put the baked
frames on a camera-facing sprite with `NearestFilter`. `meta.origin` is the effect's anchor: line it up with the
contact point, not the sprite centre.

## Look

Read [references/effect-craft.md](references/effect-craft.md) before tuning: three beats (anticipation, a 1–3 frame
impact, a long ease-out dissipation), starting lengths per effect type, value contrast at phone size, telegraph
colour, never covering the player or the board, damage-direction and low-health screen effects, the flash limit and
reduce-motion. The rules that carry creator preferences: palette from the game's art and crisp bands with no fuzz on
pixel art (`pixel-finish`), never stretched (`image-distortion`), one accent per context for telegraphs
(`context-accent-colour`), effects never draw or hide controls (`controller-layer`, `preserve-functional-controls`).

For the directional hit-spark and debris starter, run `python3 skills/gm-vfx/scripts/effects.py <outdir>` and export
`<outdir>/hit-spark.efkproj` with `skills/gm-vfx/scripts/effekseer.sh export <outdir>/hit-spark.efkproj`. Copy the
resulting `hit-spark.efk` and `Texture/` beside each other. The generator accepts a horizontal direction and
`small`, `medium` or `large` feel tier; the effect is one-shot.

## Caps

Every effect source runs under a hard cap and drops the oldest when full; an uncapped burst is a defect even if the
test scene looks fine.

- Effekseer: `maxEffects` 24 (12 at `low`), `maxInstances` 800, `maxSprites` 1600 per scene.
- HD-2D particles: the preset caps; `low` keeps about 40 % of `high` (gm-hd2d).
- Phaser emitters: `maxAliveParticles` is the live cap; `maxParticles` is a lifetime total, so an emitter that reaches
  it never fires again. Call `emitter.reserve(n)` during loading to pre-fill the pool.
- Fx3d: particles are planned before `build()`; `reserve(n)` makes n reusable impact sets.
- Game-side pools (bullets, debris, damage numbers) and their caps: gm-performance.

Starting ceiling per scene on a phone: about 300 visible particles and 8 active emitters, soft (blended, overlapping)
particles under 80. Measure before raising it (gm-performance).

## Verify

1. **Look at the options before building:** the `fx-sheet.mjs` sheet, or for Effekseer a `gm run` still of each
   candidate. Creator-facing choices go through gm-design-review with media on every option.
2. **Frames, not adjectives:** drive the moment with `gm run --inputs inputs.json --record 3s --record-fps 60` and tile
   it with `--timeline <t>:<t+0.6>:0.0167`. Check: the impact frame is the brightest; the effect is gone by its
   planned length; nothing covers the player or the board; repeats differ.
3. **Phone sizes:** gm-verify (stills at the four touch sizes, a clip for the phone); `gm look shell` must still pass
   board fill with effects playing.
4. **Cost:** `vfx.stats()` (`updateMs`, `drawMs`, effects, instances) during the busiest moment, and the frame-time
   probe in gm-performance on a stress scenario (every effect at its cap). Report the numbers.
5. **Tests:** `python3 -I -m unittest discover -s .claude/skills/gm-vfx/tests` after changing `efkgen.py` or
   `effects.py`; `node --test .claude/skills/gm-vfx/tests/fx-sheet.test.mjs` after changing the sheet script.
6. Report each unchecked item as unchecked (real iPhone, sound), never as passed.

## References

- [references/effekseer.md](references/effekseer.md): play, budget and script authoring of Effekseer effects.
- [references/effect-craft.md](references/effect-craft.md): timing, readability, screen effects, sources.
- On demand: `gm-phaser/references/particles.md`, `gm-phaser/references/filters-and-postfx.md`, `gm-three/references/postprocessing.md`,
  `gm-three/references/materials.md` (additive and transparent materials), `gm-three/references/textures.md`.

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § VFX](../gm-core/references/external-resources.md#vfx).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm look shell`, `gm run`; scripts: `scripts/effects.py`, `scripts/effekseer.sh`, `scripts/efkgen.py`, `scripts/fx-sheet.mjs`.
