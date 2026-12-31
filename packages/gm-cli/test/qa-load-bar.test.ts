import { describe, expect, it } from 'vitest';

import { judgeLoadBar } from '../src/qa-load-bar.js';

describe('judgeLoadBar', () => {
  it('fails a long load whose bar sat at 0 % and jumped to 100 % at the end (House of Loki, #3357)', () => {
    const result = judgeLoadBar([
      { at: 0, value: null },
      { at: 100, value: 0 },
      { at: 23_600, value: 100 },
      { at: 24_500, value: null },
    ]);
    expect(result.verdict).toBe('fail');
    expect(result.durationMs).toBe(24_400);
    expect(result.failure).toBe('the bar stood still at 0 % for 23.5 s of a 24.4 s load: it showed 0 % then 100 %');
  });

  it('passes a long load whose bar keeps moving', () => {
    const result = judgeLoadBar([
      { at: 0, value: 0 },
      { at: 2_500, value: 3 },
      { at: 5_000, value: 40 },
      { at: 7_500, value: 85 },
      { at: 9_000, value: 100 },
      { at: 9_300, value: null },
    ]);
    expect(result).toEqual({ verdict: 'pass', durationMs: 9_300, values: [0, 3, 40, 85, 100] });
  });

  it('fails a bar that moved early and then stood still until the last second (House of Loki after #3373)', () => {
    const result = judgeLoadBar([
      { at: 0, value: 0 },
      { at: 10_600, value: 3 },
      { at: 18_100, value: 40 },
      { at: 18_900, value: 85 },
      { at: 19_000, value: 100 },
      { at: 19_300, value: null, ready: true },
    ]);
    expect(result.verdict).toBe('fail');
    expect(result.failure).toBe(
      'the bar stood still at 0 % for 10.6 s of a 19.3 s load: it showed 0 % then 3 % then 40 % then 85 % then 100 %',
    );
  });

  it('fails when the loading screen closes because the game frame failed, even after the bar moved', () => {
    const result = judgeLoadBar([
      { at: 0, value: 0 },
      { at: 3_000, value: 40 },
      { at: 5_000, value: null, ready: false },
    ]);
    expect(result.verdict).toBe('fail');
    expect(result.failure).toBe('the loading screen closed without a ready game; the bar stopped at 40 %');
  });

  it('passes a load too short for anyone to watch the bar, even when it jumps', () => {
    expect(
      judgeLoadBar([
        { at: 0, value: 0 },
        { at: 900, value: 100 },
        { at: 1_200, value: null },
      ]).verdict,
    ).toBe('pass');
  });

  it('fails when the bar never appears or the game never finishes loading', () => {
    expect(judgeLoadBar([{ at: 0, value: null }]).failure).toBe('the game loading bar never appeared');
    expect(
      judgeLoadBar([
        { at: 0, value: 0 },
        { at: 5_000, value: 40 },
      ]).failure,
    ).toBe('the game never finished loading; the bar stopped at 40 %');
  });
});
