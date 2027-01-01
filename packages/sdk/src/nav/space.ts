import type { BoundaryEdge } from './boundary.js';
import type { Cell } from './cell.js';
import { spreading } from './spread.js';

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

/** The free cells in groups that can be walked through without leaving them, the largest first. */
export function regions(space: Space): Cell[][] {
  const { at, free, spread } = spreading(space);
  const cellOf = Int32Array.from(free);
  const parts: Cell[][] = [];
  for (const cell of space.cells) {
    if (free[at(cell)]! < 0) continue;
    parts.push(spread(at(cell)).places.map((place) => space.cells[cellOf[place]!]!));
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
