import { afterEach, describe, expect, it, vi } from 'vitest';

import { clearPointing, heardPointing, takeHeard, togglePoint, usePointing } from './point-store';
import { heardAs, POINT_BEFORE_MS } from './trail';

const heard = { from: 10_000, to: 13_000 };

describe('taps and spoken words', () => {
  it('takes a tap 1.4 s before the first words', () => expect(heardAs(8_600, heard)).toBe('said'));
  it('leaves a tap 6 s before', () => expect(heardAs(4_000, heard)).toBe('old'));
  it('takes a tap after the last word, before the final frame', () => expect(heardAs(13_000, heard)).toBe('said'));
  it('keeps a tap after the final frame for the next sentence', () => expect(heardAs(13_001, heard)).toBe('later'));
  it('ends the window at the constant', () => {
    expect(heardAs(heard.from - POINT_BEFORE_MS, heard)).toBe('said');
    expect(heardAs(heard.from - POINT_BEFORE_MS - 1, heard)).toBe('old');
  });
});

describe('two sentences in a row', () => {
  afterEach(() => {
    clearPointing();
    vi.useRealTimers();
  });

  it('give each its own tap as mark 1, and never share one', () => {
    vi.useFakeTimers();
    const brute = { canvas: 'arena', id: 'brute-1', kind: 'brute' } as const;
    const chief = { canvas: 'arena', id: 'chief-1', kind: 'chief' } as const;
    vi.setSystemTime(9_000);
    togglePoint(brute);
    vi.setSystemTime(14_000);
    togglePoint(chief);
    const first = { from: 10_000, to: 13_000 };
    expect(
      heardPointing(usePointing.getState(), first).points.map((point) => ('id' in point ? point.id : undefined)),
    ).toEqual(['brute-1']);
    takeHeard(first);
    const second = { from: 14_500, to: 16_000 };
    expect(
      heardPointing(usePointing.getState(), second).points.map((point) => ('id' in point ? point.id : undefined)),
    ).toEqual(['chief-1']);
    takeHeard(second);
    expect(usePointing.getState().points).toEqual([]);
  });
});
