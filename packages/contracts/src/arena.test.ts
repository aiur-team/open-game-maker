import { expect, it } from 'vitest';

import { arenaWaves } from './arena.js';

it('orders the waves and skips one nobody is in', () => {
  expect(arenaWaves([{ id: 'a', wave: 3 }, { id: 'b' }, { id: 'c', wave: 3 }, { id: 'd', wave: 1 }])).toEqual([
    ['b', 'd'],
    ['a', 'c'],
  ]);
});
