import { describe, expect, it } from 'vitest';

import { diffPaths } from '../src/qa/save-round-trip.js';

describe('save round trip diff', () => {
  it('names each changed path, nested and in arrays', () => {
    expect(diffPaths({ a: 1, b: { c: [1, 2] } }, { a: 1, b: { c: [1, 3] } })).toEqual(['b.c[1]']);
    expect(diffPaths({ a: 1 }, { a: 1, extra: true })).toEqual(['extra']);
    expect(diffPaths({ a: [1] }, { a: { 0: 1 } })).toEqual(['a']);
    expect(diffPaths({ x: { y: 1 } }, { x: { y: 1 } })).toEqual([]);
    expect(diffPaths(1, 2)).toEqual(['(root)']);
  });
});
