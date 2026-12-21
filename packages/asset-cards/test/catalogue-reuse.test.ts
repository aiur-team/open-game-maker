import { describe, expect, it } from 'vitest';

import { rightsExceed } from '../src/catalogue-reuse.js';
import type { LockRights } from '../src/lock-entry.js';

const allowed: LockRights = { uses: ['in-game'], audience: 'private', redistribution: 'in-build', attribution: 'A' };

describe('rightsExceed', () => {
  it('accepts equal or narrower card rights that keep the credit', () => {
    expect(rightsExceed(allowed, allowed)).toBe(false);
    expect(rightsExceed({ ...allowed, redistribution: 'none', attribution: 'A; B' }, allowed)).toBe(false);
  });

  it('refuses wider uses, audience or redistribution, or a dropped credit', () => {
    expect(rightsExceed({ ...allowed, uses: ['in-game', 'placeholder'] }, allowed)).toBe(true);
    expect(rightsExceed({ ...allowed, audience: 'public' }, allowed)).toBe(true);
    expect(rightsExceed({ ...allowed, redistribution: 'free' }, allowed)).toBe(true);
    expect(rightsExceed({ ...allowed, attribution: null }, allowed)).toBe(true);
  });
});
