import { expect, it } from 'vitest';

import { marksOf } from './marks';

it('marks a cell once, and an opening that is a problem as one that leads nowhere', () => {
  const marks = marksOf({
    problems: [
      { x: 3, y: 0 },
      { x: 0, y: 1 },
    ],
    openings: [
      { x: 0, y: 1 },
      { x: 2, y: 2 },
    ],
  });
  expect(marks.map(({ cell, kind }) => `${cell.x},${cell.y} ${kind}`)).toEqual([
    '0,1 loose',
    '3,0 problem',
    '2,2 opening',
  ]);
});

/* A pillar in front of the closed corner stands before its marks, not under them. */
it('lies over its own cell and under what stands in the next', () => {
  const [mark] = marksOf({ problems: [{ x: 2, y: 1 }] });
  expect(mark!.depth).toBeGreaterThan(3.05);
  expect(mark!.depth).toBeLessThan(4);
  expect(marksOf(undefined)).toEqual([]);
});
