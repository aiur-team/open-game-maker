import { describe, expect, it } from 'vitest';

import { MOST_DEBT_TICKS, MOST_STRETCH_MS, MOST_WITHOUT_GAP_MS, PieceGap, STRETCH_FROM_TICKS } from './piece-gap.js';

describe('PieceGap', () => {
  it('lets a game that names no gap catch up at any time', () => {
    expect(new PieceGap().free(0, 0)).toBe(true);
  });

  it('keeps catching up for a gap, and lets it run there', () => {
    const gap = new PieceGap();
    gap.set(false, 0);
    expect(gap.free(100, MOST_DEBT_TICKS)).toBe(false);
    gap.set(true, 200);
    expect(gap.free(300, MOST_DEBT_TICKS)).toBe(true);
  });

  it('catches up as before past the most debt or the longest time without a gap', () => {
    const gap = new PieceGap();
    gap.set(false, 0);
    expect(gap.free(100, MOST_DEBT_TICKS + 1)).toBe(true);
    expect(gap.free(MOST_WITHOUT_GAP_MS, 0)).toBe(false);
    gap.set(false, MOST_WITHOUT_GAP_MS);
    expect(gap.free(MOST_WITHOUT_GAP_MS + 1, 0)).toBe(true);
  });

  it('stretches a gap only for a seat clearly behind, until it is level or the stretch is used up', () => {
    const gap = new PieceGap();
    expect(gap.holds(0, STRETCH_FROM_TICKS)).toBe(false);
    gap.set(true, 0);
    expect(gap.holds(0, STRETCH_FROM_TICKS - 1)).toBe(false);
    expect(gap.holds(10, STRETCH_FROM_TICKS)).toBe(true);
    expect(gap.holds(10 + MOST_STRETCH_MS - 1, 5)).toBe(true);
    expect(gap.holds(10 + MOST_STRETCH_MS, 5)).toBe(false);
    // One stretch a gap.
    expect(gap.holds(10 + MOST_STRETCH_MS, STRETCH_FROM_TICKS)).toBe(false);
    gap.set(false, 1_000);
    expect(gap.holds(1_000, STRETCH_FROM_TICKS)).toBe(false);
    gap.set(true, 2_000);
    expect(gap.holds(2_000, STRETCH_FROM_TICKS)).toBe(true);
    expect(gap.holds(2_010, 2)).toBe(false);
  });
});
