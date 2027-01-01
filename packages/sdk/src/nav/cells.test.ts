import { expect, it } from 'vitest';

import { boundary } from './boundary.js';
import { isNarrow, parseCells, turnCells, type Cell } from './cell.js';
import { distances } from './distances.js';
import { findPath } from './grid.js';
import { checkSpace } from './space.js';

const names = (cells: readonly Cell[]) => cells.map(({ x, y }) => `${x},${y}`).sort();
const all = (drawn: Map<string, Cell[]>) => [...drawn.values()].flat();

it('reads a drawing by its characters, and nothing where a space is', () => {
  const drawn = parseCells(['#D', ' #']);
  expect(names(drawn.get('#')!)).toEqual(['0,0', '1,1']);
  expect(drawn.get('D')).toEqual([{ x: 1, y: 0 }]);
  expect(drawn.has(' ')).toBe(false);
});

it('turns from x towards y, and comes back after four quarters, mirrored too', () => {
  const cells = all(parseCells(['###', '#']));
  expect(turnCells([{ x: 1, y: 0 }], 1)).toEqual([{ x: 0, y: 1 }]);
  expect(turnCells([{ x: 1, y: 0 }], -1)).toEqual([{ x: 0, y: -1 }]);
  expect(turnCells(cells, 4)).toEqual(cells);
  expect(turnCells(turnCells(cells, 4, true), 0, true)).toEqual(cells);
  expect(names(turnCells(cells, 1, true))).not.toEqual(names(turnCells(cells, 1)));
});

/* A hole needs its edge as much as the outside does. */
it('gives a ring an edge outside and one round its hole', () => {
  const ring = all(parseCells(['###', '# #', '###']));
  expect(boundary(ring)).toHaveLength(12 + 4);
});

it('has no way through a corner, past what stands there, or through a closed side', () => {
  expect(distances({ cells: all(parseCells(['# ', ' #'])) }, { x: 0, y: 0 })({ x: 1, y: 1 })).toBeUndefined();

  const cells = all(parseCells(['###', '###']));
  const steps = distances({ cells }, { x: 0, y: 0 });
  expect([steps({ x: 0, y: 0 }), steps({ x: 2, y: 0 }), steps({ x: 2, y: 1 })]).toEqual([0, 2, 3]);
  expect(distances({ cells, blocked: [{ x: 1, y: 0 }] }, { x: 0, y: 0 })({ x: 2, y: 0 })).toBe(4);
  const fence = { cell: { x: 1, y: 0 }, edge: 'xMin' as const };
  expect(distances({ cells, closed: [fence] }, { x: 0, y: 0 })({ x: 1, y: 0 })).toBe(3);
});

it('knows nothing of cells outside the space, though it starts on a blocked one', () => {
  const cells = all(parseCells(['###', '###']));
  const steps = distances(
    {
      cells,
      blocked: [
        { x: 0, y: 0 },
        { x: 9, y: -4 },
      ],
    },
    { x: 0, y: 0 },
  );
  expect(steps({ x: 1, y: 0 })).toBe(1);
  for (const cell of [
    { x: 3, y: 0 },
    { x: -1, y: 1 },
    { x: 0, y: 2 },
  ])
    expect(steps(cell)).toBeUndefined();
});

it('tells a hall from a place to stand in', () => {
  const cells = new Set(names(all(parseCells(['### ###', '#######', '### ###']))));
  const isOpen = (x: number, y: number) => cells.has(`${x},${y}`);
  expect(isNarrow(isOpen, { x: 3, y: 1 })).toBe(true);
  expect(isNarrow(isOpen, { x: 1, y: 1 })).toBe(false);
  expect(isNarrow(isOpen, { x: 0, y: 0 })).toBe(false);
});

/* Another kind of game with the same questions: a race track that closes on itself, S its start line. */
it('reads a race track: one part, narrow all round, a lap long', () => {
  const drawn = parseCells(['#####', '#   #', '#   #', '##S##']);
  const cells = all(drawn);
  const start = drawn.get('S')![0]!;
  expect(checkSpace({ cells, openings: [start] })).toEqual({ cutOff: [], loose: [] });

  const open = new Set(names(cells));
  expect(cells.filter((cell) => isNarrow((x, y) => open.has(`${x},${y}`), cell))).toHaveLength(cells.length - 4);

  const behind = { x: start.x - 1, y: start.y };
  const lap = distances({ cells, closed: [{ cell: start, edge: 'xMin' }] }, start)(behind)!;
  expect(lap + 1).toBe(cells.length);
  const grid = Array.from({ length: 4 }, (_, y) =>
    Array.from({ length: 5 }, (_, x) => (open.has(`${x},${y}`) ? 0 : 1)),
  );
  expect(findPath(grid, 5, 4, [start.x, start.y], [behind.x, behind.y])).toHaveLength(2);
});

/* Generators ask for every piece they place. The best of many runs: a busy machine must not decide. */
it('measures 64 by 64 cells in under 2 ms', () => {
  const cells = Array.from({ length: 64 * 64 }, (_, i) => ({ x: i % 64, y: Math.floor(i / 64) }));
  let best = Infinity;
  for (let run = 0; run < 30; run += 1) {
    const began = performance.now();
    expect(distances({ cells }, { x: 0, y: 0 })({ x: 63, y: 63 })).toBe(126);
    best = Math.min(best, performance.now() - began);
  }
  expect(best).toBeLessThan(2);
});
