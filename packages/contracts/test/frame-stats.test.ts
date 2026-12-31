import { describe, expect, it } from 'vitest';

import { FrameStatsSchema } from '../src/frame-stats.js';

const summary = {
  buckets: [7000, 40, 12, 3, 1, 0],
  worstMs: 96,
  width: 1180,
  height: 820,
  dpr: 2,
  deviceKind: 'ipad',
  buildId: 'build_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  reloadedMidMatch: 1,
  loadRestarts: 1,
};

describe('FrameStatsSchema', () => {
  it('allows exactly these keys, so nothing else can be stored with a frame summary', () => {
    expect(Object.keys(FrameStatsSchema.shape).sort()).toEqual([
      'buckets',
      'buildId',
      'deviceKind',
      'dpr',
      'height',
      'loadRestarts',
      'reloadedMidMatch',
      'width',
      'worstMs',
    ]);
    expect(FrameStatsSchema.parse(summary)).toEqual(summary);
    // A summary from an app before the reload count is still accepted.
    const older = { ...summary, reloadedMidMatch: undefined };
    expect(FrameStatsSchema.parse(older)).toEqual(older);
  });

  it('takes the reload count as a small whole number only', () => {
    expect(FrameStatsSchema.safeParse({ ...summary, reloadedMidMatch: 11 }).success).toBe(false);
    expect(FrameStatsSchema.safeParse({ ...summary, reloadedMidMatch: 0.5 }).success).toBe(false);
    expect(FrameStatsSchema.safeParse({ ...summary, reloadedMidMatch: true }).success).toBe(false);
  });

  it('takes the load restart count as 1 to 10 only, left out when none', () => {
    for (const loadRestarts of [0, 11, 0.5, '1']) {
      expect(FrameStatsSchema.safeParse({ ...summary, loadRestarts }).success).toBe(false);
    }
    expect(FrameStatsSchema.safeParse({ ...summary, loadRestarts: 10 }).success).toBe(true);
  });

  it('refuses unknown keys, free text and the wrong bucket count', () => {
    expect(FrameStatsSchema.safeParse({ ...summary, userId: 'u-1' }).success).toBe(false);
    expect(FrameStatsSchema.safeParse({ ...summary, deviceKind: 'my iPad' }).success).toBe(false);
    expect(FrameStatsSchema.safeParse({ ...summary, buildId: 'any text' }).success).toBe(false);
    expect(FrameStatsSchema.safeParse({ ...summary, buildId: 'mynameis_01ARZ3NDEKTSV4RRFFQ69G5FAV' }).success).toBe(
      false,
    );
    expect(FrameStatsSchema.safeParse({ ...summary, buckets: [1, 2, 3, 4, 5] }).success).toBe(false);
    expect(FrameStatsSchema.safeParse({ ...summary, worstMs: 1.5 }).success).toBe(false);
  });
});
