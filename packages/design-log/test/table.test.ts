import { describe, expect, it } from 'vitest';

import { isLastShare, setCell, shares } from '../src/table.js';

/** What a chest may hold, by weight. */
const chest = [
  { id: 'potion', label: 'Potion', weight: 2 },
  { id: 'fire', label: 'Fire potion', weight: 4 },
  { id: 'food', label: 'Food', weight: 4 },
  { id: 'coins', label: 'Coins', weight: 0 },
];
/** Computer rivals of a puzzle game, with a list tuned by hand that no column shows. */
const rivals = [
  { name: 'Kit', pace: 4, nerve: 0.5, moves: [3, 1, 2] },
  { name: 'Ari', pace: 7, nerve: 0.9, moves: [1, 1] },
];

describe('rows with several values', () => {
  /* A weight alone says nothing: 2 may be half of all or next to nothing. */
  it('gives each weight as its part of the whole', () => {
    expect(shares(chest, 'weight')).toEqual([20, 40, 40, 0]);
    expect(shares([{ weight: 0 }], 'weight')).toEqual([0]);
  });

  it('changes one value of one row, and keeps what no column shows', () => {
    const next = setCell(rivals, 1, 'pace', 9);
    expect(next).toEqual([rivals[0], { ...rivals[1], pace: 9 }]);
    expect(rivals[1]!.pace).toBe(7);
  });

  /* An empty chest looks like a fault. */
  it('knows the last weight above nothing', () => {
    const only = setCell(setCell(chest, 1, 'weight', 0), 2, 'weight', 0);
    expect(only.map((_, row) => isLastShare(only, row, 'weight'))).toEqual([true, false, false, false]);
    expect(isLastShare(chest, 0, 'weight')).toBe(false);
  });
});
