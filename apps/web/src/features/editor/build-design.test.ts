import { afterEach, expect, it, vi } from 'vitest';
import { getBuildDesign } from './api';

afterEach(() => vi.unstubAllGlobals());

it('requests a release design when two releases share an artifact', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ buildId: 'build-1' }));
  vi.stubGlobal('fetch', fetch);
  await getBuildDesign('game-1', { gameId: 'game-1', buildId: 'build-1', id: 'release-2' });
  expect(fetch).toHaveBeenCalledWith('/api/v1/games/game-1/builds/build-1/design?release=release-2', expect.anything());
});
