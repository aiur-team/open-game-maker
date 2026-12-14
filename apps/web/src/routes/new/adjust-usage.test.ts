import { expect, it } from 'vitest';
import { distinctGameCount, distinctGameCountForAssets } from './adjust-usage';

it('counts games rather than usage locations, including the empty case', () => {
  expect(distinctGameCount([])).toBe(0);
  expect(distinctGameCount([{ game: 'one' }, { game: 'one' }, { game: 'two' }])).toBe(2);
});

it('counts each game once across all assets in a pack or set', () => {
  expect(distinctGameCountForAssets([])).toBe(0);
  expect(
    distinctGameCountForAssets([
      { usedIn: [{ game: 'one' }, { game: 'one' }] },
      { usedIn: [{ game: 'one' }, { game: 'two' }] },
      { usedIn: [] },
    ]),
  ).toBe(2);
});
