import { describe, expect, it } from 'vitest';

import { firstDifference, formatSave, getPointer, parseSave, setPointer } from '../src/json.js';

describe('saves as text', () => {
  it('keeps the bytes of an imported save and leaves other saves plain JSON', () => {
    const save = { saveSchemaVersion: 2, data: Uint8Array.of(0, 255, 7) };
    expect(parseSave(formatSave(save))).toEqual(save);
    const plain = { saveSchemaVersion: 1, data: { x: [1, null], name: 'a' } };
    expect(formatSave(plain)).toBe(JSON.stringify(plain, null, 2));
  });
});

describe('json pointers', () => {
  it('reads and writes escaped segments without touching the source', () => {
    const doc = { globals: { 'a/b': 1, 'player.speed': 2 } };
    const next = setPointer(doc, '/globals/a~1b', 5);
    expect(getPointer(next.doc, '/globals/a~1b')).toBe(5);
    expect(doc.globals['a/b']).toBe(1);
    expect(next.patch).toEqual({ op: 'replace', path: ['globals', 'a/b'], value: 5 });
  });

  it('names the first differing path', () => {
    expect(firstDifference({ a: { b: 1, c: 2 } }, { a: { b: 1, c: 3 } })).toBe('/a/c');
    expect(firstDifference({ a: 1 }, { a: 1 })).toBeNull();
  });
});
