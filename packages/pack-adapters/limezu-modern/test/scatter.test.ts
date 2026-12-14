import { expect, it } from 'vitest';

import { TopdownMap } from '../src/map.js';
import { scatterProps } from '../src/scatter.js';

const width = 10;
const height = 10;
const cells = Array.from({ length: width * height }, (_, i) => ({ x: i % width, y: Math.floor(i / width) }));
// Origins stay a cell inside the edge so every 2x2 tree lies on the map.
const region = cells.filter(({ x, y }) => x < width - 1 && y < height - 1);
const path = Array.from({ length: width }, (_, x) => ({ x, y: 4 }));

// The props are only useful if TopdownMap reads them back as solid where the card says so, and never on the path.
it('writes props that TopdownMap reads as objects and collides without touching the path', () => {
  const objects = scatterProps(
    region,
    [
      { asset: 'limezu/bush', w: 1, h: 1 },
      { asset: 'limezu/tree', w: 2, h: 2 },
    ],
    0.6,
    { seed: 8, avoid: path, boundaries: [], boundaryDensity: 0 },
    { scale: 32, firstId: 5 },
  );
  expect(objects.length).toBeGreaterThan(3);
  expect(objects.map(({ id }) => id)).toEqual(objects.map((_, i) => 5 + i));

  const map = new TopdownMap(
    {
      orientation: 'orthogonal',
      width,
      height,
      tilewidth: 32,
      tileheight: 32,
      tilesets: [],
      layers: [{ type: 'objectgroup', name: 'props', objects }],
    },
    32,
  );
  expect(map.objects.map(({ asset }) => asset)).toEqual(objects.map(({ properties }) => properties[0]!.value));
  const grid = map.collisionGrid((object) => object.asset === 'limezu/tree');
  const solidCells = grid.flat().filter(Boolean).length;
  expect(solidCells).toBe(objects.filter(({ properties }) => properties[0]!.value === 'limezu/tree').length * 4);
  expect(grid[4]!.some(Boolean)).toBe(false);
});

it('rejects a prop without a whole cell size', () => {
  expect(() =>
    scatterProps(
      region,
      [{ asset: 'x', w: 0.5, h: 1 }],
      1,
      { seed: 1, avoid: [], boundaries: [], boundaryDensity: 0 },
      {
        scale: 32,
      },
    ),
  ).toThrow(/whole size/);
});
