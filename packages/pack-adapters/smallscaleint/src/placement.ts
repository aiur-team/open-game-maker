import type { Cell } from '@gm/sdk/proc';

export { scatter, type Cell, type ScatterRules } from '@gm/sdk/proc';

const key = ({ x, y }: Cell): string => `${x},${y}`;
const neighbors = ({ x, y }: Cell): Cell[] => [
  { x: x + 1, y },
  { x, y: y + 1 },
  { x: x - 1, y },
  { x, y: y - 1 },
];

/** Find a shortest connected path through the supplied walkable cells, including both ends. */
export function path(from: Cell, to: Cell, walkable: readonly Cell[]): Cell[] {
  const cells = new Map(walkable.map((cell) => [key(cell), cell]));
  const start = key(from);
  const end = key(to);
  if (!cells.has(start) || !cells.has(end)) throw new Error('path endpoints must be walkable');
  const previous = new Map<string, string | null>([[start, null]]);
  const queue = [from];
  for (let i = 0; i < queue.length && !previous.has(end); i++) {
    const current = queue[i]!;
    for (const next of neighbors(current)) {
      const nextKey = key(next);
      if (cells.has(nextKey) && !previous.has(nextKey)) {
        previous.set(nextKey, key(current));
        queue.push(next);
      }
    }
  }
  if (!previous.has(end)) throw new Error('path endpoints are disconnected');
  const result: Cell[] = [];
  for (let cursor: string | null = end; cursor !== null; cursor = previous.get(cursor)!) {
    result.push(cells.get(cursor)!);
  }
  return result.reverse();
}
