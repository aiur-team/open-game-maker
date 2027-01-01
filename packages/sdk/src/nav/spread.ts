import type { Cell } from './cell.js';
import type { Space } from './space.js';

const TAKEN = -1;

/** The one search through a space, from side to side, nearest first. `more` is a cell to know besides its own. */
export function spreading({ cells, blocked = [], closed = [] }: Space, more?: Cell) {
  let [left, top, right, bottom] = more ? [more.x, more.y, more.x, more.y] : [0, 0, 0, 0];
  if (!more && cells[0]) ({ x: left, y: top } = cells[0]);
  for (const { x, y } of cells) {
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    if (y > bottom) bottom = y;
  }
  /* Rows of numbers with a border round the space, no texts as keys: generators ask for every piece they place. */
  const width = right - left + 3;
  const index = (x: number, y: number) => (y - top + 1) * width + x - left + 1;
  /** Where a cell is in the rows. 0, in the border, for every cell outside. */
  const at = ({ x, y }: Cell) => (x < left || x > right || y < top || y > bottom ? 0 : index(x, y));

  /** For each place the number of its cell, or TAKEN: nothing there, blocked, or come to. */
  const free = new Int32Array(width * (bottom - top + 3)).fill(TAKEN);
  for (let i = 0; i < cells.length; i += 1) free[index(cells[i]!.x, cells[i]!.y)] = i;
  for (const cell of blocked) free[at(cell)] = TAKEN;

  const ways = [1, width, -1, -width];
  const shut = new Set<number>();
  for (const { cell, edge } of closed) {
    const here = at(cell);
    if (!here) continue;
    const way = { xMax: 0, yMax: 1, xMin: 2, yMin: 3 }[edge];
    shut.add(here * 4 + way);
    shut.add((here + ways[way]!) * 4 + ((way + 2) % 4));
  }

  /** Everything that can be reached from a place, itself first, and the steps to each. Takes it out of `free`. */
  function spread(from: number): { places: number[]; steps: number[] } {
    const places = [from];
    const steps = [0];
    free[from] = TAKEN;
    for (let next = 0; next < places.length; next += 1) {
      const here = places[next]!;
      for (let way = 0; way < 4; way += 1) {
        const beside = here + ways[way]!;
        if (free[beside] === TAKEN || (shut.size > 0 && shut.has(here * 4 + way))) continue;
        free[beside] = TAKEN;
        places.push(beside);
        steps.push(steps[next]! + 1);
      }
    }
    return { places, steps };
  }
  return { at, free, spread };
}
