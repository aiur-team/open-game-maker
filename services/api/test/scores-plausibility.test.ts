import { describe, expect, it } from 'vitest';

import { scorePlausibility } from '../src/scores/plausibility.js';

const points = { order: 'desc', unit: 'points', max: 30_000, minRunMs: 2_000 } as const;
const time = { order: 'asc', unit: 'ms', minRunMs: 2_000 } as const;

describe('score plausibility', () => {
  it('flags a negative score even when its board is unknown', () => {
    expect(scorePlausibility({ value: -1 })).toEqual(['implausible_value']);
    expect(scorePlausibility({ value: 0 })).toEqual([]);
  });

  it('flags values above the declared maximum or ten times an established descending best', () => {
    expect(scorePlausibility({ value: 30_001 }, points)).toEqual(['implausible_value']);
    expect(scorePlausibility({ value: 30_000 }, points)).toEqual([]);
    expect(scorePlausibility({ value: 1_001 }, points, 100)).toEqual(['implausible_value']);
    expect(scorePlausibility({ value: 1_000 }, points, 100)).toEqual([]);
    expect(scorePlausibility({ value: 1_001 }, points, 99)).toEqual([]);
    expect(scorePlausibility({ value: 100_000 }, time, 100)).toEqual([]);
  });

  it('enforces minimum observed duration and minimum time-board value independently', () => {
    expect(scorePlausibility({ value: 50, run: { durationMs: 1_999 } }, points)).toEqual(['too_fast']);
    expect(scorePlausibility({ value: 50, run: { durationMs: 2_000 } }, points)).toEqual([]);
    expect(scorePlausibility({ value: 1_999 }, time)).toEqual(['too_fast']);
    expect(scorePlausibility({ value: 2_000 }, time)).toEqual([]);
    expect(scorePlausibility({ value: 50 }, { ...time, unit: 'points' })).toEqual([]);
    expect(scorePlausibility({ value: -1 }, time)).toEqual(['implausible_value', 'too_fast']);
  });
});
