import { describe, expect, it } from 'vitest';

import type { Cell } from '../nav/cell.js';
import { parseCells, regions, type Space } from '../nav/space.js';
import { scatterOpen } from './scatter-open.js';

const key = ({ x, y }: Cell) => `${x},${y}`;
/** `.` can be stood on, `o` is a way in, `#` has something on it. */
const space = (...rows: string[]): Space => {
  const cells = parseCells(rows);
  const at = (mark: string) => cells.filter((cell) => cell.mark === mark);
  return { cells, blocked: at('#'), openings: at('o') };
};
const cellsOf = (placed: readonly { cell: Cell }[]) => placed.map(({ cell }) => key(cell));
const beside = ({ x, y }: Cell) => [
  { x: x + 1, y },
  { x: x - 1, y },
  { x, y: y + 1 },
  { x, y: y - 1 },
];
const stones = ['stone', 'candle'];
const open = space(...Array<string>(6).fill('........'));

/** A furnished room, and a street with a crossing that trees and stones stand beside: both are only cells. */
const room = space('....o...', '........', '..##....', '..##....', '........', '........');
const street = space('    ....    ', '    ....    ', 'o..........o', '............', '    ....    ');

/** A shape grown cell by cell from its number, with a few things in it and up to three ways in. */
function grown(number: number): Space {
  let state = number * 7919 + 1;
  const random = (below: number) => (state = (state * 48271) % 2147483647) % below;
  const cells = new Map<string, Cell>([['0,0', { x: 0, y: 0 }]]);
  while (cells.size < 12 + number * 3) {
    const from = [...cells.values()][random(cells.size)]!;
    const next = beside(from)[random(4)]!;
    cells.set(key(next), next);
  }
  const all = [...cells.values()];
  const some = (many: number) => Array.from({ length: many }, () => all[random(all.length)]!);
  return { cells: all, blocked: some(number % 5), openings: some(number % 4) };
}

describe('scatterOpen', () => {
  it('gives the same pieces for the same amount and seed, and others for another seed', () => {
    for (const place of [room, street]) {
      const first = scatterOpen(place, stones, 60, 7);
      expect(first.length).toBeGreaterThan(3);
      expect(scatterOpen({ ...place, cells: [...place.cells].reverse() }, stones, 60, 7)).toEqual(first);
      expect(scatterOpen(place, stones, 60, 8)).not.toEqual(first);
    }
    expect(scatterOpen(room, stones, 0, 7)).toEqual([]);
  });

  it('adds to what is there when there should be more', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const more = new Set(scatterOpen(open, stones, 60, seed).map((piece) => JSON.stringify(piece)));
      const before = scatterOpen(open, stones, 40, seed);
      const kept = before.filter((piece) => more.has(JSON.stringify(piece)));
      expect(kept.length).toBeGreaterThanOrEqual(before.length * 0.75);
    }
  });

  it('leaves a corridor and the cells beside a way in alone', () => {
    expect(scatterOpen(space('......'), stones, 100, 3)).toEqual([]);
    for (let seed = 1; seed <= 20; seed++) {
      const taken = cellsOf(scatterOpen(room, stones, 100, seed));
      for (const cell of ['4,0', '3,0', '5,0', '4,1']) expect(taken).not.toContain(cell);
    }
  });

  it('goes around a closed side as around a wall', () => {
    /* Two rows with a fence between them, and one gap at its end: the gap has to stay. */
    const closed = [0, 1, 2, 3, 4].map((x) => ({ cell: { x, y: 0 }, edge: 'yMax' as const }));
    for (let seed = 1; seed <= 20; seed++) {
      const fenced = { ...space('......', '......'), closed };
      const blocked = scatterOpen(fenced, stones, 100, seed).map(({ cell }) => cell);
      expect(regions({ ...fenced, blocked })).toHaveLength(1);
    }
  });

  /* A game refuses a place nobody can walk through, and a thing nobody can walk up to looks like a mistake. */
  it('never closes a way or walls a piece in, in any shape', () => {
    for (let number = 0; number < 20; number++) {
      const place = grown(number);
      const before = regions(place).length;
      const cells = new Set(place.cells.map(key));
      const standing = new Set(place.blocked!.map(key));
      const isFree = (cell: Cell) => cells.has(key(cell)) && !standing.has(key(cell));
      for (let seed = 1; seed <= 20; seed++)
        for (const amount of [5, 25, 50, 75, 100]) {
          const placed = scatterOpen(place, stones, amount, seed).map(({ cell }) => cell);
          const taken = new Set(placed.map(key));
          const where = `shape ${number}, seed ${seed}, ${amount}`;
          expect(regions({ ...place, blocked: [...place.blocked!, ...placed] }), where).toHaveLength(before);
          for (const cell of placed) {
            const [right, left, down, up] = beside(cell).map(isFree);
            expect(isFree(cell) && (right || left) && (down || up), `${where}: a passage`).toBe(true);
            expect(
              beside(cell).some((next) => isFree(next) && !taken.has(key(next))),
              `${where}: walled in`,
            ).toBe(true);
          }
        }
    }
  });
});
