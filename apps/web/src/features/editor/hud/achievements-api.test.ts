import { afterEach, describe, expect, it, vi } from 'vitest';

import { getEarnedAchievements, type PlayerAchievement } from './achievements-api';

afterEach(() => vi.unstubAllGlobals());

describe('earned achievements query', () => {
  it('returns only the authenticated player’s earned achievements for the game', async () => {
    const earned: PlayerAchievement = {
      key: 'find-key',
      title: 'Found the key',
      description: 'Open the crypt',
      icon: 'key.png',
      hidden: false,
      retired: false,
      target: 1,
      progress: 1,
      earned: true,
      awardedAt: '2026-12-12T08:00:00.000Z',
    };
    const locked = { ...earned, key: 'boss', title: '???', progress: 0, earned: false, awardedAt: null };
    const fetch = vi.fn().mockResolvedValue(Response.json({ achievements: [earned, locked] }));
    vi.stubGlobal('fetch', fetch);

    await expect(getEarnedAchievements('game/one')).resolves.toEqual([earned]);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      '/api/v1/games/game%2Fone/achievements',
      expect.objectContaining({ credentials: 'include' }),
    );
  });
});
