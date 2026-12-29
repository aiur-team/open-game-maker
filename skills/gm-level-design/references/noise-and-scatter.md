# Noise and scatter

Load for generated terrain, biomes, natural clusters or scattered props. Use `@gm/sdk/proc`: `createNoise(seed, { type,
frequency })`, `fbm`, `ridge`, `scatter` and `scatterFootprints`. No own noise code.

## Terrain

- `noise.at2(x, y)` gives -1 to 1. `fbm(noise, x, y)` adds octaves, each about twice as fine and half as strong, and
  gives 0 to about 0.97; `ridge` gives sharp crests and can go a little over 1. Clamp before you compare with a limit.
- Start with frequency: one hill should be 1-2 screens wide. Then octaves: 4-5. Detail finer than one tile is lost work.
- Flat valleys and steep peaks: raise the height to a power of 2-3. Steps: round it to a number of levels.
- An island: subtract the distance from the centre, 0 in the middle and 1 at the edge, before the water limit.
- Biomes need two fields, height and moisture, from two different seeds. With one seed the wet places are always the high ones.
- Classic Perlin noise is 0 at every whole grid point. If the map is flat, frequency × cell size is a whole number.

## Scatter

- `scatter` places by seeded chance on free cells, denser along `boundaries`, never on `avoid`: put paths, doors and spawns there.
  `scatterFootprints` does it for props larger than one cell.
- Pure random placement clumps and leaves holes. For even spacing take one point per grid cell and move it at random
  inside its cell; for clusters multiply the density by a slow noise field.
- Keep the seed per area, not per frame, so an area looks the same when the player comes back.

How dense, and what stands beside what, is [dressing](dressing.md).

Source: ideas from `procedural-gen` in gamedev-skills/awesome-gamedev-agent-skills@184b72be (Apache-2.0, Copyright 2026
Abhishek Barali; licence and list of changes in `vendor/gamedev/`), rewritten for the SDK's own noise.
