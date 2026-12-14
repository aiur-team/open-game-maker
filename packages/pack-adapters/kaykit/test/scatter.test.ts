import { expect, it } from 'vitest';

import { parseKitMap, writeKitMap } from '../src/map.js';
import { scatterKit } from '../src/scatter.js';

const region = Array.from({ length: 144 }, (_, i) => ({ x: i % 12, y: Math.floor(i / 12) }));
const path = Array.from({ length: 12 }, (_, x) => ({ x, y: 6 }));
const rules = { seed: 4, avoid: path, boundaries: [], boundaryDensity: 0 };
const log = {
  asset: 'kaykit/forest/log',
  footprint: [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
  ],
};

// The game places what parseKitMap reads, so the assembler is only useful if its output survives the Tiled round trip.
it('dresses a kit map that round-trips through Tiled with every turned footprint clear of the path and each other', () => {
  const placements = scatterKit(
    region,
    [log, { asset: 'kaykit/forest/rock', footprint: [{ x: 0, y: 0 }] }],
    0.6,
    rules,
  );
  const read = parseKitMap(writeKitMap({ gridM: 2, width: 12, height: 12, placements }, 32)).placements;
  expect(read).toEqual(placements);

  const covered = placements.flatMap(({ asset, cell: [x, y], turns }) => {
    if (asset !== log.asset) return [`${x},${y}`];
    const [dx, dy] = [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ][turns]!;
    return [`${x},${y}`, `${x + dx!},${y + dy!}`];
  });
  expect(new Set(covered).size).toBe(covered.length);
  expect(covered.some((id) => id.endsWith(',6'))).toBe(false);
  // Natural dressing rotates through the piece's facings instead of repeating one.
  expect(new Set(placements.map(({ turns }) => turns)).size).toBeGreaterThan(1);
});

it('keeps a piece to the facings it allows and its origin height', () => {
  const placements = scatterKit(region, [{ ...log, turns: [1], z: 0.5 }], 0.6, rules);
  expect(placements.length).toBeGreaterThan(0);
  expect(placements.every(({ turns, z }) => turns === 1 && z === 0.5)).toBe(true);
});
