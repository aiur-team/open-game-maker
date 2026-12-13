import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../lib/api/client';
import { getAnalyticsAttempts, getAnalyticsFunnel, getAnalyticsOverview } from './api';

afterEach(() => vi.unstubAllGlobals());

describe('creator analytics queries', () => {
  it('uses the authenticated owner routes with date filters and typed results', async () => {
    const overview = { plays: 8, players: 7, medianActiveSec: 90, completionRate: 0.5, testRuns: 1, byRelease: [] };
    const funnel = { markers: [{ marker: 'checkpoint', reached: 7, rate: 1 }], dropOff: [] };
    const attempts = [{ scope: 'caves', attempts: 8, clears: 4, clearRate: 0.5, stuck: 0 }];
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json(overview))
      .mockResolvedValueOnce(Response.json(funnel))
      .mockResolvedValueOnce(Response.json({ attempts }));
    vi.stubGlobal('fetch', fetch);

    await expect(getAnalyticsOverview('game/test', { from: '2026-11-01', to: '2026-11-30' })).resolves.toEqual(
      overview,
    );
    await expect(getAnalyticsFunnel('game/test')).resolves.toEqual(funnel);
    await expect(getAnalyticsAttempts('game/test', { to: '2026-11-30' })).resolves.toEqual(attempts);

    const authenticated = expect.objectContaining({ credentials: 'include' });
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      '/api/v1/games/game%2Ftest/analytics/overview?from=2026-11-01&to=2026-11-30',
      authenticated,
    );
    expect(fetch).toHaveBeenNthCalledWith(2, '/api/v1/games/game%2Ftest/analytics/funnel', authenticated);
    expect(fetch).toHaveBeenNthCalledWith(
      3,
      '/api/v1/games/game%2Ftest/analytics/attempts?to=2026-11-30',
      authenticated,
    );
  });

  it('propagates owner denial as an API error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ error: 'forbidden' }, { status: 403 })));
    await expect(getAnalyticsOverview('game')).rejects.toMatchObject(new ApiError(403, { error: 'forbidden' }));
  });
});
