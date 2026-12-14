import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { reviewScreens } from '../src/look/screens.js';
import { tempDir } from './helpers.js';

function screens(entry: object) {
  const game = tempDir('gm-screens-settle-');
  mkdirSync(join(game, 'review'));
  writeFileSync(
    join(game, 'review/decisions.json'),
    JSON.stringify({ screens: { board: { target: 't.png', ...entry } } }),
  );
  return () => reviewScreens(game);
}

/* A versus board is designed after its countdown, so parity must run the game's clock that long first (core #2110). */
it('reads how long a screen settles before its parity still, and refuses a value that is not a duration', () => {
  expect(screens({ settleMs: 3200 })()[0]).toMatchObject({ name: 'board', settleMs: 3200 });
  expect(screens({})()[0]).not.toHaveProperty('settleMs');
  for (const settleMs of [-1, 1.5, '3200', 60_001])
    expect(screens({ settleMs })).toThrow('settleMs must be a whole number of milliseconds up to 60000');
});
