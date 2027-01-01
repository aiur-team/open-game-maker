import { expect, it } from 'vitest';

import type { Cell } from '../proc/scatter.js';
import { checkSpace, parseCells, regions, type Space } from './space.js';

/** Drawn as rows: `#` a cell, `o` something on it, `D` an opening, a space nothing. */
function drawn(...rows: string[]): Required<Omit<Space, 'closed'>> {
  const all = (marks: string) =>
    rows.flatMap((row, y) => [...row].flatMap((mark, x) => (marks.includes(mark) ? [{ x, y }] : [])));
  return { cells: all('#oD'), blocked: all('o'), openings: all('D') };
}
const names = (cells: readonly Cell[]) => cells.map(({ x, y }) => `${x},${y}`).sort();

/* The drawing of the board: a corner of a room behind pillars. */
it('finds the corner of a room that its pillars close off', () => {
  const room = drawn('####o##', '####o##', '####ooo', 'D######', '#######', '#######', '###D###');
  const { cutOff, loose } = checkSpace(room);
  expect(names(cutOff)).toEqual(['5,0', '5,1', '6,0', '6,1']);
  expect(loose).toEqual([]);
  expect(checkSpace({ ...room, blocked: room.blocked.slice(1) })).toEqual({ cutOff: [], loose: [] });
});

it('finds a door that leads nowhere', () => {
  const { cutOff, loose } = checkSpace(drawn('  ####', '  ####', 'D ####', '  ###D'));
  expect(names(loose)).toEqual(['0,2']);
  expect(names(cutOff)).toEqual(['0,2']);
});

/* A different kind of game: a street section with fences between its lanes. It needs nothing the room doesn't. */
it('finds the yard of a street block that its fence shuts in, from either side of the fence', () => {
  const street = drawn('D#####D', '#######');
  const fence = [0, 1, 2, 3, 4, 5, 6].map((x) => ({ cell: { x, y: 0 }, edge: 'yMax' as const }));
  const yard = names(street.cells.filter(({ y }) => y === 1));
  expect(names(checkSpace({ ...street, closed: fence }).cutOff)).toEqual(yard);
  const seenFromTheYard = fence.map(({ cell }) => ({ cell: { ...cell, y: 1 }, edge: 'yMin' as const }));
  expect(names(checkSpace({ ...street, closed: seenFromTheYard }).cutOff)).toEqual(yard);
  expect(checkSpace({ ...street, closed: fence.slice(1) }).cutOff).toEqual([]);
});

/* The larger part has no way in, so a player never sees it. */
it('goes by the part that can be entered, not by the largest', () => {
  expect(names(checkSpace(drawn('D# ###')).cutOff)).toEqual(['3,0', '4,0', '5,0']);
  expect(names(checkSpace(drawn('## ###')).cutOff)).toEqual(['0,0', '1,0']);
});

it('knows a blocked opening, and an empty space', () => {
  expect(checkSpace({ cells: [{ x: 0, y: 0 }], openings: [{ x: 4, y: 4 }] }).loose).toEqual([{ x: 4, y: 4 }]);
  expect(checkSpace({ cells: [] })).toEqual({ cutOff: [], loose: [] });
});

it('puts the largest part first and never joins over a corner', () => {
  expect(regions(drawn('# ', ' ##')).map((part) => part.length)).toEqual([2, 1]);
});

it('reads cells from rows, and leaves a space out', () => {
  expect(parseCells(['#. ', ' D'])).toEqual([
    { x: 0, y: 0, mark: '#' },
    { x: 1, y: 0, mark: '.' },
    { x: 1, y: 1, mark: 'D' },
  ]);
});
