import type { Frame, Page } from 'playwright';
import { describe, expect, it, vi } from 'vitest';

import { diffPaths, saveRoundTrip } from '../src/qa/save-round-trip.js';

describe('save round trip diff', () => {
  it('names each changed path, nested and in arrays', () => {
    expect(diffPaths({ a: 1, b: { c: [1, 2] } }, { a: 1, b: { c: [1, 3] } })).toEqual(['b.c[1]']);
    expect(diffPaths({ a: 1 }, { a: 1, extra: true })).toEqual(['extra']);
    expect(diffPaths({ a: [1] }, { a: { 0: 1 } })).toEqual(['a']);
    expect(diffPaths({ x: { y: 1 } }, { x: { y: 1 } })).toEqual([]);
    expect(diffPaths(1, 2)).toEqual(['(root)']);
  });
});

it.each([null, undefined])('does not report a round trip when game state is %s', async (state) => {
  const reload = vi.fn();
  const page = { reload } as unknown as Page;
  const frame = { evaluate: async (callback: () => unknown) => callback() } as unknown as Frame;
  vi.stubGlobal('window', { __gm: { renderGameToText: () => ({ state }) } });
  try {
    expect(await saveRoundTrip(page, frame, 'http://127.0.0.1', 1000)).toEqual({
      ok: false,
      differences: [],
      error: 'the game exposes no serialized state',
    });
    expect(reload).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
