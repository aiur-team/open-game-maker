// @vitest-environment node
import { expect, it } from 'vitest';

import { replaceAnchors, replaceOnce } from './stage-patch.js';

it('replaces one exact anchor literally and rejects missing or repeated anchors', () => {
  expect(replaceOnce('a MATCH z', 'MATCH', '$&', 'test anchor')).toBe('a $& z');
  expect(() => replaceOnce('a z', 'MATCH', 'x', 'test anchor')).toThrow('Unexpected test anchor');
  expect(() => replaceOnce('MATCH MATCH', 'MATCH', 'x', 'test anchor')).toThrow('Unexpected test anchor');
  expect(() => replaceOnce('aaaa', 'aaa', 'x', 'test anchor')).toThrow('Unexpected test anchor');
});

it('replaces an ordered section and refuses missing, duplicate or reversed boundaries', () => {
  expect(replaceAnchors('before BEGIN old END after', 'BEGIN', 'END', 'new ', 'section')).toBe('before new END after');
  for (const source of ['BEGIN old', 'BEGIN BEGIN END', 'END BEGIN', 'BEGIN END END']) {
    expect(() => replaceAnchors(source, 'BEGIN', 'END', 'new ', 'section')).toThrow('Unexpected section');
  }
  expect(() => replaceAnchors('BEGINEND', 'BEGINEND', 'END', 'new ', 'section')).toThrow('Unexpected section');
});
