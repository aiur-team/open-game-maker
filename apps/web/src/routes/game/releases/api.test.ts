import { QueryObserver } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '../../../app/query';
import { adminKeys } from '../../admin/api';
import { getPublishPreview, getRollbackPreview, listReleases, publishRelease, rollbackRelease } from './api';

describe('release requests', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps preview reads separate from release writes and encodes identifiers', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(json({ releases: [] })));
    vi.stubGlobal('fetch', fetchMock);

    await listReleases('game/one');
    await getPublishPreview('game/one', 'build/one');
    await publishRelease('game/one', 'build/one', { summary: 'Boss room', items: [] });
    await getRollbackPreview('game/one', 'release/one');
    await rollbackRelease('game/one', 'release/one');

    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
      '/api/v1/games/game%2Fone/releases',
      '/api/v1/games/game%2Fone/publish-preview?buildId=build%2Fone',
      '/api/v1/games/game%2Fone/publish',
      '/api/v1/games/game%2Fone/rollback-preview?releaseId=release%2Fone',
      '/api/v1/games/game%2Fone/rollback',
    ]);
    expect(fetchMock.mock.calls[2]?.[1]).toEqual(
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ buildId: 'build/one', changelog: { summary: 'Boss room', items: [] } }),
      }),
    );
    expect(fetchMock.mock.calls[4]?.[1]).toEqual(
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ releaseId: 'release/one' }) }),
    );
  });

  it('refreshes the staff directory after publishing and rolling back', async () => {
    const queryKey = [...adminKeys.games(), 'moderation-directory', 'admin', 'session'];
    let publishedVersion: string | null = null;
    vi.stubGlobal('fetch', async (path: string) => {
      if (path.endsWith('/publish')) publishedVersion = '2.0.0';
      if (path.endsWith('/rollback')) publishedVersion = '1.0.0';
      return json({ version: publishedVersion });
    });
    const directory = new QueryObserver(queryClient, {
      queryKey,
      queryFn: async () => [{ publishedVersion }],
      initialData: [{ publishedVersion }],
      staleTime: Infinity,
    });
    const unsubscribe = directory.subscribe(() => {});
    try {
      await publishRelease('game', 'build', { summary: 'Boss room', items: [] });
      expect(directory.getCurrentResult().data).toEqual([{ publishedVersion: '2.0.0' }]);

      await rollbackRelease('game', 'older-release');
      expect(directory.getCurrentResult().data).toEqual([{ publishedVersion: '1.0.0' }]);
    } finally {
      unsubscribe();
      queryClient.removeQueries({ queryKey });
    }
  });

  it('reads the list of games again, which gives the menu its version number', async () => {
    let version = '1.0.0';
    vi.stubGlobal('fetch', async (path: string) => {
      if (path.endsWith('/publish')) version = '2.0.0';
      return json({ version });
    });
    const queryKey = ['games', 'user', 'creator'];
    const list = new QueryObserver(queryClient, {
      queryKey,
      queryFn: async () => version,
      initialData: version,
      staleTime: Infinity,
    });
    const unsubscribe = list.subscribe(() => {});
    try {
      await publishRelease('game', 'build', { summary: 'Boss room', items: [] });
      expect(list.getCurrentResult().data).toBe('2.0.0');
    } finally {
      unsubscribe();
      queryClient.removeQueries({ queryKey });
    }
  });

  it('restarts a pending first staff directory read after publishing', async () => {
    const queryKey = [...adminKeys.games(), 'moderation-directory', 'admin', 'session'];
    const oldGames = [{ publishedVersion: '1.0.0' }];
    const publishedGames = [{ publishedVersion: '2.0.0' }];
    let resolveFirstRead!: (games: typeof oldGames) => void;
    const firstRead = new Promise<typeof oldGames>((resolve) => {
      resolveFirstRead = resolve;
    });
    const readDirectory = vi
      .fn<() => Promise<typeof oldGames>>()
      .mockReturnValueOnce(firstRead)
      .mockResolvedValue(publishedGames);
    vi.stubGlobal('fetch', async () => json({ version: '2.0.0' }));
    const directory = new QueryObserver(queryClient, { queryKey, queryFn: readDirectory });
    const unsubscribe = directory.subscribe(() => {});
    const publish = publishRelease('game', 'build', { summary: 'Boss room', items: [] });

    try {
      await vi.waitFor(() => expect(readDirectory).toHaveBeenCalledTimes(2));
      resolveFirstRead(oldGames);
      await publish;
      expect(directory.getCurrentResult().data).toEqual(publishedGames);
    } finally {
      resolveFirstRead(oldGames);
      await publish;
      unsubscribe();
      queryClient.removeQueries({ queryKey });
    }
  });
});

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
}
