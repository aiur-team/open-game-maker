import { SeededRng } from '@gm/sdk/core';
import { describe, expect, it } from 'vitest';

import { loadCardModule } from './test-support.js';

type Option = { id: string; rare: boolean; level: number; maxLevel: number };
type Draft = {
  offset: number;
  offer(rng: SeededRng, pool: readonly Option[], banished: ReadonlySet<string>): Option[];
  step(deltaMs: number, confirmHeld: boolean, focused: number): number | null;
};
const feel = { optionCount: 3, rareBaseChance: 0.05, pityStep: 0.01, pickGuardMs: 300 };
const pool: Option[] = Array.from({ length: 12 }, (_, index) => ({
  id: `option-${index}`,
  rare: index >= 9,
  level: index === 0 ? 5 : 0,
  maxLevel: 5,
}));

async function draft(): Promise<Draft> {
  const card = (await loadCardModule(import.meta.url)) as { DraftOffer: new (tuning: typeof feel) => Draft };
  return new card.DraftOffer(feel);
}

describe('draft offer card', () => {
  it('offers distinct options and never one that is maxed or banished', async () => {
    const offers = await draft();
    const rng = new SeededRng(7);
    for (let round = 0; round < 50; round += 1) {
      const hand = offers.offer(rng, pool, new Set(['option-1']));
      expect(new Set(hand.map((option) => option.id)).size).toBe(3);
      expect(hand.map((option) => option.id)).not.toContain('option-0');
      expect(hand.map((option) => option.id)).not.toContain('option-1');
    }
  });

  it('gives every seat the same hand from the same shared seed', async () => {
    const a = (await draft()).offer(new SeededRng(42), pool, new Set());
    const b = (await draft()).offer(new SeededRng(42), pool, new Set());
    expect(a).toEqual(b);
  });

  it('makes a rare option more likely after each hand without one (bad-luck protection)', async () => {
    const offers = await draft();
    const commons = pool.filter((option) => !option.rare);
    const before = offers.offset;
    offers.offer(new SeededRng(1), commons, new Set());
    expect(offers.offset).toBeCloseTo(before + 3 * feel.pityStep);
  });

  it('ignores a confirm still held from gameplay and takes the first fresh press after the guard', async () => {
    const offers = await draft();
    offers.offer(new SeededRng(3), pool, new Set());
    expect(offers.step(16, true, 1)).toBeNull();
    expect(offers.step(400, true, 1)).toBeNull();
    expect(offers.step(16, false, 1)).toBeNull();
    expect(offers.step(16, true, 2)).toBe(2);
  });
});
