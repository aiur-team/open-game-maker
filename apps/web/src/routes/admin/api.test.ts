import { afterEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '../../app/query';
import { adminRequest, fetchAdminBuilds, importAdminGame, markAdminMailOpened } from './api';

describe('admin requests', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reports a rejected admin request while the role query refreshes', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 403 })));
    let finishRefresh!: () => void;
    const refresh = new Promise<void>((resolve) => (finishRefresh = resolve));
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockReturnValue(refresh);
    const onError = vi.fn();
    const request = adminRequest('/admin/mail').catch(onError);

    try {
      await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(expect.objectContaining({ status: 403 })));
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['admin', 'me'] });
    } finally {
      finishRefresh();
      await request;
    }
  });

  it('times out a stuck import or mark-opened request', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal('fetch', fetch);
    const importGame = importAdminGame(
      {
        title: 'Example',
        repo: { owner: 'example', name: 'games', path: 'games/example' },
        daemon: { port: 4031, checkoutPath: '/srv/games' },
        visibility: 'listed',
        repoVisibility: 'private',
      },
      'u1',
    );
    const markOpened = markAdminMailOpened('message', 'u1');
    const settled = Promise.allSettled([importGame, markOpened]);

    await vi.advanceTimersByTimeAsync(10_000);

    expect(await settled).toEqual([
      { status: 'rejected', reason: new Error('Request timed out') },
      { status: 'rejected', reason: new Error('Request timed out') },
    ]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('joins the build list with every game and account, not only those with builds', async () => {
    const game = (id: string) => ({ id, title: id, ownerId: 'u1', visibility: 'private', delistedAt: null });
    const builds = [{ job: { id: 'j1' }, game: game('g1'), member: { userId: 'u2', email: null }, retries: 0 }];
    const games = [game('g1'), { ...game('g2'), delistedAt: '2026-11-01T00:00:00.000Z' }];
    const accounts = [
      { userId: 'u1', email: 'owner@example.test' },
      { userId: 'u2', email: 'kid@example.test' },
    ];
    const bodies: Record<string, unknown> = {
      '/api/v1/admin/builds': { builds },
      '/api/v1/admin/games?includeDelisted=1': { games },
      '/api/v1/admin/budget': { accounts },
    };
    const request = vi.fn((path: string) =>
      Promise.resolve(
        new Response(JSON.stringify(bodies[path] ?? {}), {
          status: path in bodies ? 200 : 404,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    vi.stubGlobal('fetch', request);

    await expect(fetchAdminBuilds()).resolves.toEqual({ builds, games, accounts });
    expect(request).toHaveBeenCalledTimes(3);
  });
});
