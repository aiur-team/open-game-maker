import type { Cell } from './cell.js';
import type { Space } from './space.js';
import { spreading } from './spread.js';

/**
 * How many steps every free cell is from one, walking from side to side. Ask with a cell: `undefined` where there is no
 * way. The first cell counts even when something stands on it.
 */
export function distances(space: Space, from: Cell): (cell: Cell) => number | undefined {
  const { at, free, spread } = spreading(space, from);
  const { places, steps } = spread(at(from));
  const found = new Int32Array(free.length).fill(-1);
  for (let i = 0; i < places.length; i += 1) found[places[i]!] = steps[i]!;
  return (cell) => {
    const far = found[at(cell)]!;
    return far < 0 ? undefined : far;
  };
}
