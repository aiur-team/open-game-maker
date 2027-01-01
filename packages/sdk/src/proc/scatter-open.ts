import type { Cell } from '../nav/cell.js';
import type { Space } from '../nav/space.js';
import { scatter } from './scatter.js';

const key = ({ x, y }: Cell) => `${x},${y}`;
const sides = [
  { edge: 'xMax', back: 'xMin', dx: 1, dy: 0 },
  { edge: 'yMax', back: 'yMin', dx: 0, dy: 1 },
  { edge: 'xMin', back: 'xMax', dx: -1, dy: 0 },
  { edge: 'yMin', back: 'yMax', dx: 0, dy: -1 },
] as const;
/** More is added in steps of this size, so that what one amount placed is still there at the next. */
const STEP = 5;

/**
 * Strews pieces over a space, more of them along its edge, from bare (0) to full (100). Each of them is solid, and still
 * everything stays within reach: no free part is cut in two, no passage one cell wide is taken, each piece has a free
 * cell beside it, and the cells at an opening stay free. Whatever `blocked` names is left as it is.
 */
export function scatterOpen<T>(
  space: Space,
  palette: readonly T[],
  amount: number,
  seed: number,
): { cell: Cell; item: T }[] {
  const { blocked = [], closed = [], openings = [] } = space;
  const shut = new Set(closed.map(({ cell, edge }) => `${key(cell)}:${edge}`));
  const standing = new Set(blocked.map(key));
  const cells = space.cells.filter((cell) => !standing.has(key(cell))).sort((a, b) => a.y - b.y || a.x - b.x);
  const free = new Set(cells.map(key));
  /** The free cells a step away from this one. */
  const around = ({ x, y }: Cell): Cell[] =>
    sides.flatMap(({ edge, back, dx, dy }) => {
      const next = { x: x + dx, y: y + dy };
      const isOpen = free.has(key(next)) && !shut.has(`${x},${y}:${edge}`) && !shut.has(`${key(next)}:${back}`);
      return isOpen ? [next] : [];
    });
  /** Both ways across are closed: whoever passes here passes this cell. */
  const isPassage = (cell: Cell) => {
    const next = around(cell);
    return next.every(({ x }) => x === cell.x) || next.every(({ y }) => y === cell.y);
  };
  /** The cells around this one still reach each other without it, by the ring of eight. */
  const isSpare = (cell: Cell, next: readonly Cell[]) => {
    const waiting = new Set(next.map(key));
    const ring = [next[0]!];
    const seen = new Set([key(cell), key(next[0]!)]);
    for (const one of ring) {
      waiting.delete(key(one));
      for (const other of around(one)) {
        if (seen.has(key(other)) || Math.max(Math.abs(other.x - cell.x), Math.abs(other.y - cell.y)) > 1) continue;
        seen.add(key(other));
        ring.push(other);
      }
    }
    return !waiting.size;
  };

  const rules = {
    seed,
    avoid: [
      ...openings.flatMap(({ x, y }) => [{ x, y }, ...sides.map(({ dx, dy }) => ({ x: x + dx, y: y + dy }))]),
      ...cells.filter(isPassage),
    ],
    /* A cell with fewer than four ways out lies at the edge. */
    boundaries: cells.flatMap(({ x, y }) =>
      sides.flatMap(({ dx, dy }) => (free.has(`${x + dx},${y + dy}`) ? [] : [{ x: x + dx, y: y + dy }])),
    ),
  };
  const placed: { cell: Cell; item: T }[] = [];
  const pieces = new Map<string, Cell>();
  const tried = new Set<string>();
  const steps = Array.from({ length: Math.ceil(amount / STEP) }, (_, step) => Math.min((step + 1) * STEP, amount));
  for (const upTo of steps)
    for (const piece of scatter(cells, palette, (upTo / 100) * 0.5, {
      ...rules,
      boundaryDensity: (upTo / 100) * 0.2,
    })) {
      const { cell } = piece;
      const id = key(cell);
      if (tried.has(id)) continue;
      tried.add(id);
      const next = around(cell);
      if (!next.length || !isSpare(cell, next)) continue;
      free.delete(id);
      const isReached = sides.every(({ dx, dy }) => {
        const other = pieces.get(`${cell.x + dx},${cell.y + dy}`);
        return !other || around(other).length > 0;
      });
      if (isReached) {
        pieces.set(id, cell);
        placed.push(piece);
      } else free.add(id);
    }
  return placed;
}
