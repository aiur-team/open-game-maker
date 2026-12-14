import { describe, expect, it } from 'vitest';

import { scatter, scatterFootprints, type Cell } from './scatter.js';

const grid = (w: number, h: number): Cell[] =>
  Array.from({ length: w * h }, (_, i) => ({ x: i % w, y: Math.floor(i / w) }));

describe('scatter', () => {
  it('is seeded and independent of region order', () => {
    const rules = { seed: 9, avoid: [], boundaries: [], boundaryDensity: 0 };
    const forward = scatter(grid(12, 12), ['a', 'b', 'c'], 0.4, rules);
    const backward = scatter(grid(12, 12).reverse(), ['a', 'b', 'c'], 0.4, rules);
    const key = ({ cell, item }: { cell: Cell; item: string }) => `${cell.x},${cell.y}:${item}`;
    expect(forward.map(key).sort()).toEqual(backward.map(key).sort());
    expect(forward.length).toBeGreaterThan(0);
    expect(scatter(grid(12, 12), ['a', 'b', 'c'], 0.4, { ...rules, seed: 10 }).map(key)).not.toEqual(forward.map(key));
  });
});

describe('scatterFootprints', () => {
  // A 2x2 prop must never cover a path cell next to its origin, nor overlap another prop: either reads as a bug.
  it('keeps whole footprints off avoided cells and off each other', () => {
    const path = Array.from({ length: 10 }, (_, x) => ({ x, y: 5 }));
    const placed = scatterFootprints(
      grid(10, 10),
      [{ size: 2 }],
      1,
      {
        seed: 3,
        avoid: path,
        boundaries: [],
        boundaryDensity: 0,
      },
      () => [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 0, y: 1 },
        { x: 1, y: 1 },
      ],
    );
    const covered = placed.flatMap(({ cell }) => [
      `${cell.x},${cell.y}`,
      `${cell.x + 1},${cell.y}`,
      `${cell.x},${cell.y + 1}`,
      `${cell.x + 1},${cell.y + 1}`,
    ]);
    expect(placed.length).toBeGreaterThan(4);
    expect(new Set(covered).size).toBe(covered.length);
    expect(covered.some((id) => id.endsWith(',5'))).toBe(false);
  });

  it('rejects a footprint without its origin', () => {
    expect(() =>
      scatterFootprints(grid(2, 2), ['x'], 1, { seed: 1, avoid: [], boundaries: [], boundaryDensity: 0 }, () => [
        { x: 1, y: 0 },
      ]),
    ).toThrow(/origin/);
  });
});
