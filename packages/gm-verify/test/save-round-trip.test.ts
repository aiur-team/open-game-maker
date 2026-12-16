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

it.each([{ state: undefined }, { state: null, stateUnavailable: true }, { state: {}, stateUnavailable: true }])(
  'does not report a round trip when game state is unavailable: %j',
  async (text) => {
    const reload = vi.fn();
    const page = { reload } as unknown as Page;
    const frame = { evaluate: async (callback: () => unknown) => callback() } as unknown as Frame;
    vi.stubGlobal('window', { __gm: { renderGameToText: () => text } });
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
  },
);

it('accepts null state only when the game reports it is available', async () => {
  const frame = {
    evaluate: async (callback: () => unknown) => callback(),
    url: () => 'https://games.test/g/game/build/index.html',
    waitForFunction: vi.fn(),
  } as unknown as Frame;
  const reload = vi.fn();
  const page = { reload, frames: () => [frame] } as unknown as Page;
  let stateUnavailable = false;
  vi.stubGlobal('window', { __gm: { renderGameToText: () => ({ state: null, stateUnavailable }) } });
  try {
    expect(await saveRoundTrip(page, frame, 'http://127.0.0.1', 1000)).toEqual({ ok: true, differences: [] });
    expect(reload).toHaveBeenCalledOnce();
    stateUnavailable = true;
    expect(await saveRoundTrip(page, frame, 'http://127.0.0.1', 1000)).toEqual({
      ok: false,
      differences: [],
      error: 'the game exposes no serialized state',
    });
    expect(reload).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
