import type { BoundaryEdge, CellEdge } from '../iso/boundary.js';
import type { Cell } from '../proc/scatter.js';

/** A place made of cells: a room, a street, a stretch of track. Nothing here knows which. */
export interface Space {
  /** Everything that can be stood on, were it empty. */
  cells: readonly Cell[];
  /** Cells that something stands on. */
  blocked?: readonly Cell[];
  /** Sides of cells that nobody passes, from either cell. Around the space it is closed anyway. */
  closed?: readonly BoundaryEdge[];
  /** Cells where the space is entered or left. */
  openings?: readonly Cell[];
}

const key = ({ x, y }: Cell) => `${x},${y}`;
const sides: readonly { edge: CellEdge; back: CellEdge; dx: number; dy: number }[] = [
  { edge: 'xMax', back: 'xMin', dx: 1, dy: 0 },
  { edge: 'yMax', back: 'yMin', dx: 0, dy: 1 },
  { edge: 'xMin', back: 'xMax', dx: -1, dy: 0 },
  { edge: 'yMin', back: 'yMax', dx: 0, dy: -1 },
];

/** The free cells in groups that can be walked through without leaving them, the largest first. */
export function regions({ cells, blocked = [], closed = [] }: Space): Cell[][] {
  const taken = new Set(blocked.map(key));
  const free = new Map(cells.filter((cell) => !taken.has(key(cell))).map((cell) => [key(cell), cell]));
  const shut = new Set(closed.map(({ cell, edge }) => `${key(cell)}:${edge}`));
  const parts: Cell[][] = [];
  for (const [id, first] of free) {
    free.delete(id);
    const part = [first];
    /* The list grows while it is read. */
    for (const cell of part) {
      for (const { edge, back, dx, dy } of sides) {
        const beside = key({ x: cell.x + dx, y: cell.y + dy });
        const next = free.get(beside);
        if (!next || shut.has(`${key(cell)}:${edge}`) || shut.has(`${beside}:${back}`)) continue;
        free.delete(beside);
        part.push(next);
      }
    }
    parts.push(part);
  }
  return parts.sort((a, b) => b.length - a.length);
}

/**
 * What nobody can reach. The space is its largest part that has an opening, or its largest one when none has.
 * `cutOff` are the free cells outside it, `loose` the openings that don't lead into it.
 */
export function checkSpace(space: Space): { cutOff: Cell[]; loose: Cell[] } {
  const { openings = [] } = space;
  const opens = new Set(openings.map(key));
  const parts = regions(space);
  const main = parts.find((part) => part.some((cell) => opens.has(key(cell)))) ?? parts[0] ?? [];
  const inside = new Set(main.map(key));
  return {
    cutOff: parts.filter((part) => part !== main).flat(),
    loose: openings.filter((cell) => !inside.has(key(cell))),
  };
}

/** The cells of a place written down in rows, each with its character. A space is no cell. */
export const parseCells = (rows: readonly string[]): (Cell & { mark: string })[] =>
  rows.flatMap((row, y) => [...row].flatMap((mark, x) => (mark === ' ' ? [] : [{ x, y, mark }])));
