import { createHash } from 'node:crypto';

import { PROFILES, type CachePlan, type CachePlanEntry, type Tier } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { profileBudgetReports } from '../src/commands/build/assets/budget.js';

function file(url: string, bytes: number, fields: Partial<CachePlanEntry> = {}): CachePlanEntry {
  return {
    sha256: createHash('sha256').update(url).digest('hex'),
    url,
    bytes,
    kind: 'sprite',
    phase: 'ready',
    tiers: ['*'],
    ...fields,
  };
}

function plan(tiers: Tier[], entries: CachePlanEntry[], totals: Partial<CachePlan['totals']>): CachePlan {
  const empty = {
    boot: { bytes: 0, files: 0 },
    ready: { bytes: 0, files: 0 },
    stream: { bytes: 0, files: 0 },
  };
  return {
    version: 1,
    gameId: 'fixture',
    buildId: 'fixture',
    built: '2026-12-12T00:00:00Z',
    sdkVersion: '0.0.0',
    tiers,
    entries,
    totals: { desktop: empty, mobile: empty, low: empty, ...totals },
  };
}

describe('portable asset budgets', () => {
  it('reports each built profile tier and uses per-tier residency for boot bytes', () => {
    const rows = profileBudgetReports(
      plan(
        ['mini', 'mobile'],
        [
          file('/a/shared.png', 120, { assetPhasesByTier: { mini: ['boot', 'lazy:scene'], mobile: ['lazy:scene'] } }),
          file('/a/music.mp3', 200, {
            kind: 'music',
            phase: 'stream',
            tiers: ['mini'],
            assetPhasesByTier: { mini: ['lazy:music'] },
          }),
          file('/a/mobile.png', 80, { phase: 'boot', tiers: ['mobile'] }),
        ],
        {
          mini: {
            boot: { bytes: 0, files: 0 },
            ready: { bytes: 120, files: 1 },
            stream: { bytes: 200, files: 1 },
          },
          mobile: {
            boot: { bytes: 80, files: 1 },
            ready: { bytes: 120, files: 1 },
            stream: { bytes: 0, files: 0 },
          },
        },
      ),
    );

    expect(rows).toEqual([
      {
        profile: 'web',
        tier: 'mobile',
        bundleBytes: 200,
        bootBytes: 80,
        limits: { boot: PROFILES.web.budgets.boot },
        exceeded: [],
      },
      {
        profile: 'mini',
        tier: 'mini',
        bundleBytes: 320,
        bootBytes: 120,
        limits: { bundle: PROFILES.mini.budgets.bundle, boot: PROFILES.mini.budgets.boot },
        exceeded: [],
      },
      {
        profile: 'handheld-android',
        tier: 'mobile',
        bundleBytes: 200,
        bootBytes: 80,
        limits: {
          bundle: PROFILES['handheld-android'].budgets.bundle,
          boot: PROFILES['handheld-android'].budgets.boot,
        },
        exceeded: [],
      },
    ]);
  });

  const miniBootLimit = PROFILES.mini.budgets.boot!;

  it.each([
    { bytes: miniBootLimit - 1, status: undefined },
    { bytes: miniBootLimit, status: 'warn' },
    { bytes: miniBootLimit * 1.25 - 1, status: 'warn' },
    { bytes: miniBootLimit * 1.25, status: 'fail' },
  ])('uses the profile threshold for $bytes boot bytes', ({ bytes, status }) => {
    const rows = profileBudgetReports(
      plan(['mini'], [file('/a/main.png', bytes, { assetPhasesByTier: { mini: ['boot'] } })], {
        mini: {
          boot: { bytes: 0, files: 0 },
          ready: { bytes, files: 1 },
          stream: { bytes: 0, files: 0 },
        },
      }),
    );

    expect(rows[0]?.exceeded).toEqual(
      status
        ? [
            {
              metric: 'boot',
              value: bytes,
              limit: miniBootLimit,
              status,
              largestFiles: [{ path: '/a/main.png', bytes }],
            },
          ]
        : [],
    );
  });

  it('names the largest in-tier files when the mini bundle is 30% over budget', () => {
    const limit = PROFILES.mini.budgets.bundle!;
    const bytes = Math.ceil(limit * 1.3);
    const larger = Math.ceil(limit * 0.7);
    const smaller = bytes - larger;
    const [row] = profileBudgetReports(
      plan(
        ['mini'],
        [
          file('/a/small.png', smaller, { assetPhasesByTier: { mini: ['lazy:scene'] } }),
          file('/a/big.mp3', larger, {
            kind: 'music',
            phase: 'stream',
            tiers: ['mini'],
            assetPhasesByTier: { mini: ['lazy:music'] },
            sourcePath: 'a/big.mp3',
            ids: ['t3:fixture/audio/intro'],
          }),
        ],
        {
          mini: {
            boot: { bytes: 0, files: 0 },
            ready: { bytes: smaller, files: 1 },
            stream: { bytes: larger, files: 1 },
          },
        },
      ),
    );

    expect(row).toMatchObject({
      bundleBytes: bytes,
      bootBytes: 0,
      exceeded: [
        {
          metric: 'bundle',
          value: bytes,
          limit,
          status: 'fail',
          largestFiles: [
            { path: 'a/big.mp3', bytes: larger, ids: ['t3:fixture/audio/intro'] },
            { path: '/a/small.png', bytes: smaller },
          ],
        },
      ],
    });
  });
});
