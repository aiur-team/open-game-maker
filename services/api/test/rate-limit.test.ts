import { describe, expect, it } from 'vitest';

import { createRateLimiter } from '../src/auth/rate-limit.js';

describe('createRateLimiter', () => {
  it('resets a key after its fixed window', () => {
    const allow = createRateLimiter(2, 1_000, 2);

    expect(allow('a', 0)).toBe(true);
    expect(allow('a', 1)).toBe(true);
    expect(allow('a', 2)).toBe(false);
    expect(allow.resetAt('a')).toBe(1_000);
    expect(allow('a', 1_000)).toBe(true);
  });

  it('fails closed for fresh keys at capacity and reclaims expired keys', () => {
    const allow = createRateLimiter(10, 1_000, 2);

    expect(allow('a', 0)).toBe(true);
    expect(allow('b', 0)).toBe(true);
    expect(allow('x'.repeat(321), 0)).toBe(false);
    expect(allow('c', 1)).toBe(false);
    expect(allow('c', 1_000)).toBe(true);
    expect(allow('a', 1_000)).toBe(true);
    expect(allow('b', 1_000)).toBe(false);
  });

  it('tells whether a key has to wait without counting a try', () => {
    const allow = createRateLimiter(1, 1_000, 1);

    expect(allow.spent('a', 0)).toBe(false);
    expect(allow('a', 0)).toBe(true);
    expect(allow.spent('a', 1)).toBe(true);
    // Fails closed as well: with no room left to count a key, it has to wait.
    expect(allow.spent('b', 1)).toBe(true);
    expect(allow.spent('b', 1_000)).toBe(false);
  });
});
