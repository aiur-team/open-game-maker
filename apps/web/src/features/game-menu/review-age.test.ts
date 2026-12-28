import { describe, expect, it } from 'vitest';
import { reviewAge } from './review-age';

describe('reviewAge', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  it('uses minutes, hours, and days at their boundaries', () => {
    expect(reviewAge('2026-12-03T11:35:00Z', now)).toBe('25m');
    expect(reviewAge('2026-12-03T09:00:00Z', now)).toBe('3h');
    expect(reviewAge('2026-12-01T12:00:00Z', now)).toBe('2d');
    expect(reviewAge('2026-12-03T11:00:00Z', now)).toBe('1h');
    expect(reviewAge('2026-12-02T12:00:00Z', now)).toBe('1d');
    expect(reviewAge('2026-12-03T11:59:00Z', now)).toBe('1m');
    expect(reviewAge('2026-12-03T11:59:01Z', now)).toBe('now');
  });
  it('handles missing, invalid, and future timestamps', () => {
    expect(reviewAge(undefined, now)).toBeUndefined();
    expect(reviewAge('invalid', now)).toBeUndefined();
    expect(reviewAge('2026-12-03T12:01:00Z', now)).toBe('now');
  });
});
