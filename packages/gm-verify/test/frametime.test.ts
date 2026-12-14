import { describe, expect, it } from 'vitest';

import { percentile, summarizeFrames, waitForQuietHost } from '../src/frametime.js';

const steady = Array.from({ length: 600 }, () => 16.7);
const gate = { budgetMs: 33.3, hitchMs: 50 };

describe('summarizeFrames', () => {
  it('passes a steady 60 fps run against the 30 fps budget', () => {
    const stats = summarizeFrames(steady, gate);
    expect(stats).toMatchObject({ pass: true, p95: 16.7, fps: 59.9 });
  });

  it('fails a run with one hitch even when p95 is fine', () => {
    const stats = summarizeFrames([...steady, 120], gate);
    expect(stats).toMatchObject({ p95: 16.7, hitches: 1, worstHitches: [120], pass: false });
  });

  it('fails a run steadily slower than budget without any hitch', () => {
    const stats = summarizeFrames(
      Array.from({ length: 300 }, () => 40),
      gate,
    );
    expect(stats).toMatchObject({ hitches: 0, overBudget: 100, pass: false });
  });

  it('never passes a run with no frames', () => {
    expect(summarizeFrames([], gate).pass).toBe(false);
  });

  it('uses nearest-rank percentiles', () => {
    const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(percentile(ten, 95)).toBe(10);
    expect(percentile(ten, 50)).toBe(5);
  });
});

describe('waitForQuietHost', () => {
  it('waits for the load to fall to the limit', async () => {
    const readings = [3, 2, 0.5];
    const result = await waitForQuietHost({ waitMs: 1_000, pollMs: 1, read: () => readings.shift()! });
    expect(result).toEqual({ loadPerCore: 0.5, quiet: true });
    expect(readings).toEqual([]);
  });

  it('gives up at the deadline with the last reading', async () => {
    const result = await waitForQuietHost({ waitMs: 0, read: () => 4 });
    expect(result).toEqual({ loadPerCore: 4, quiet: false });
  });
});
