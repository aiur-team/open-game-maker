import { describe, expect, it } from 'vitest';

import { formatUnitCount, formatUnits, formatUsage } from './units';

describe('formatUnits', () => {
  it('uses the instance unit with friendly precision', () => {
    expect(formatUnits(1_500_000, 'coin')).toBe('1.5 coins');
    expect(formatUnits(1_000_000, 'coin')).toBe('1 coin');
    expect(formatUnits(2_345, 'coin')).toBe('0.0023 coins');
    expect(formatUnits(9_200_000, 'energy')).toBe('9.2 energy');
    expect(formatUnits(0, 'energy')).toBe('0 energy');
  });

  it('uses the configured micro-dollar conversion rate', () => {
    expect(formatUnits(250_000, 'star', 100_000)).toBe('2.5 stars');
  });

  it('rounds micro-dollar values without adding qualifier copy', () => {
    expect(formatUnits(123, 'dollar')).toBe('0.0001 dollars');
    expect(formatUnits(1, 'dollar')).toBe('0 dollars');
  });

  it('places the instance unit once after the reservation total', () => {
    expect(formatUsage(1.5, 4, 'coins')).toBe('1.5 of 4 coins');
  });

  it('formats unit counts the API already converted', () => {
    expect(formatUnitCount(1, 'coins')).toBe('1 coin');
    expect(formatUnitCount(42, 'stars')).toBe('42 stars');
  });
});
