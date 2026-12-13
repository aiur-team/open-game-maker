import { afterEach, describe, expect, it, vi } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';
import { createGameRow } from '../src/games/games.js';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

const player: TestUser = {
  kind: 'user',
  userId: 'player',
  email: 'player@example.test',
  displayName: 'Player',
  platformRole: 'none',
  capability: 'player',
};
const creator: TestUser = { ...player, userId: 'creator', email: 'creator@example.test', capability: 'creator' };

afterEach(() => vi.unstubAllGlobals());

describe('web shell authorization', () => {
  it('opts only the requested game document into cross-origin isolation', async () => {
    const { app } = await makeApp(makeDeps());
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>app</html>')),
    );
    const normal = await app.request('/api/v1/web-shell/g/game');
    const isolated = await app.request('/api/v1/web-shell/g/game?wasmThreads=1&mode=edit');
    const nonGame = await app.request('/api/v1/web-shell/g/game/versions?wasmThreads=1');
    expect(normal.headers.has('cross-origin-embedder-policy')).toBe(false);
    expect(nonGame.headers.has('cross-origin-embedder-policy')).toBe(false);
    expect(isolated.headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(isolated.headers.get('cross-origin-embedder-policy')).toBe('require-corp');
    expect(isolated.headers.get('cache-control')).toBe('no-store');
    expect(isolated.headers.get('vary')).toBe('Cookie, Accept');
  });

  it('authorizes the preview shell without fetching production HTML', async () => {
    const deps = makeDeps();
    installUsers(deps, [player, creator]);
    const { app } = await makeApp(deps);
    const getShell = vi.fn().mockResolvedValue(new Response('<html>production</html>'));
    vi.stubGlobal('fetch', getShell);
    const accept = 'application/vnd.ogm.web-shell-authorization';
    const path = '/api/v1/web-shell/new';

    const denied = await app.request(path, { headers: { ...asUser(player.userId), accept } });
    expect(denied.status).toBe(403);
    expect(denied.headers.get('cache-control')).toBe('no-store');

    const allowed = await app.request(path, { headers: { ...asUser(creator.userId), accept } });
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get('cache-control')).toBe('no-store');
    expect(allowed.headers.has('cross-origin-embedder-policy')).toBe(false);
    expect(await allowed.text()).toBe('');

    const isolated = await app.request('/api/v1/web-shell/g/game?wasmThreads=1&mode=edit', {
      headers: { ...asUser(creator.userId), accept },
    });
    expect(isolated.status).toBe(204);
    expect(isolated.headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(isolated.headers.get('cross-origin-embedder-policy')).toBe('require-corp');
    expect(await isolated.text()).toBe('');
    expect(getShell).not.toHaveBeenCalled();

    const production = await app.request(path, { headers: asUser(creator.userId) });
    expect(production.status).toBe(200);
    expect(await production.text()).toBe('<html>production</html>');
    expect(getShell).toHaveBeenCalledOnce();
  });

  it('refuses direct Player requests for creator pages before fetching the shell', async () => {
    const deps = makeDeps();
    const other = createGameRow(deps.db, {
      ownerId: creator.userId,
      title: 'Hidden Game',
      repoVisibility: 'private',
    });
    const listed = createGameRow(deps.db, {
      ownerId: creator.userId,
      title: 'Listed Game',
      repoVisibility: 'private',
    });
    deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, listed.id)).run();
    installUsers(deps, [player, creator]);
    const { app } = await makeApp(deps);
    const getShell = vi.fn().mockResolvedValue(new Response('<html>app</html>'));
    vi.stubGlobal('fetch', getShell);
    for (const path of [
      '/new',
      '/new/',
      '/NEW',
      '/n%65w',
      '/admin/builds',
      '/g/game?mode=edit',
      '/G/game?mode=edit',
      '/g/game/versions',
      '/g/game/releases',
      '/g/game/merge/a',
      `/g/${listed.id}/resources?mode=edit`,
      '/g/showcase/assets',
      '/g/showcase/merge',
      '/g/showcase/play',
      '/g/showcase/releases',
      '/g/showcase/resources',
      '/g/showcase/review-play-test',
      '/g/showcase/versions',
      '/game/a/review/b',
      '/castle/review',
      '/castle/review/a',
      '/castle/edit',
      '/live/castle/ticket',
    ]) {
      const response = await app.request(`/api/v1/web-shell${path}`, { headers: asUser(player.userId) });
      expect(response.status, path).toBe(403);
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
    expect(getShell).not.toHaveBeenCalled();
    expect((await app.request('/api/v1/web-shell/g/other', { headers: asUser(player.userId) })).status).toBe(403);
    expect((await app.request(`/api/v1/web-shell/${other.slug}`, { headers: asUser(player.userId) })).status).toBe(403);
    expect((await app.request(`/api/v1/web-shell/play/${other.slug}`, { headers: asUser(player.userId) })).status).toBe(
      403,
    );
    expect((await app.request('/api/v1/web-shell/play/%68idden-game', { headers: asUser(player.userId) })).status).toBe(
      403,
    );
    expect((await app.request('/api/v1/web-shell/g/game?mode=edit', { headers: asUser(creator.userId) })).status).toBe(
      200,
    );
    expect((await app.request(`/api/v1/web-shell/g/${listed.id}`, { headers: asUser(player.userId) })).status).toBe(
      200,
    );
    expect(getShell).toHaveBeenCalledTimes(2);
  });

  it('serves the app shell on retired showcase bookmarks so the client can redirect', async () => {
    const deps = makeDeps();
    installUsers(deps, [player, creator]);
    const { app } = await makeApp(deps);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>app</html>')),
    );

    for (const user of [player, creator]) {
      const response = await app.request('/api/v1/web-shell/G/%73howcase/blobs//?mode=edit', {
        headers: asUser(user.userId),
      });
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('<html>app</html>');
    }
  });

  it('allows listed games by slug and id while rejecting private ones', async () => {
    const deps = makeDeps();
    const game = createGameRow(deps.db, {
      ownerId: creator.userId,
      title: 'Catalogue Game',
      repoVisibility: 'private',
    });
    deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, game.id)).run();
    const other = createGameRow(deps.db, {
      ownerId: creator.userId,
      title: 'Other Game',
      repoVisibility: 'private',
    });
    installUsers(deps, [player, creator]);
    const { app } = await makeApp(deps);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>app</html>')));
    expect((await app.request(`/api/v1/web-shell/g/${game.id}`, { headers: asUser(player.userId) })).status).toBe(200);
    expect((await app.request(`/api/v1/web-shell/g/${game.slug}`, { headers: asUser(player.userId) })).status).toBe(
      200,
    );
    expect((await app.request(`/api/v1/web-shell/g/${other.slug}`, { headers: asUser(player.userId) })).status).toBe(
      403,
    );
  });

  it('serves the last good shell when an upstream refresh fails', async () => {
    const deps = makeDeps();
    installUsers(deps, [creator]);
    const { app } = await makeApp(deps);
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('<html>cached</html>'))
      .mockRejectedValue(new Error('upstream unavailable'));
    vi.stubGlobal('fetch', fetch);
    expect(await (await app.request('/api/v1/web-shell/join/token')).text()).toBe('<html>cached</html>');
    expect(await (await app.request('/api/v1/web-shell/signin')).text()).toBe('<html>cached</html>');
  });

  it('falls back to the cached shell when the origin fetch times out', async () => {
    const { app } = await makeApp(makeDeps());
    let aborted = false;
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('cached'))
      .mockImplementation((_input, init) => {
        const signal = init.signal as AbortSignal;
        return new Promise((_resolve, reject) => {
          if (signal.aborted) reject(signal.reason);
          else
            signal.addEventListener(
              'abort',
              () => {
                aborted = true;
                reject(signal.reason);
              },
              { once: true },
            );
        });
      });
    vi.stubGlobal('fetch', fetch);
    expect(await (await app.request('/api/v1/web-shell/signin')).text()).toBe('cached');
    expect(await (await app.request('/api/v1/web-shell/signin')).text()).toBe('cached');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(aborted).toBe(true);
  });

  it('replaces the cached shell after a successful refresh', async () => {
    const deps = makeDeps();
    const { app } = await makeApp(deps);
    const fetch = vi.fn().mockResolvedValueOnce(new Response('old')).mockResolvedValue(new Response('new'));
    vi.stubGlobal('fetch', fetch);
    expect(await (await app.request('/api/v1/web-shell/signin')).text()).toBe('old');
    expect(await (await app.request('/api/v1/web-shell/signin')).text()).toBe('new');
  });

  it('does not join a refresh started before a deploy', async () => {
    const { app } = await makeApp(makeDeps());
    let finishOld!: (response: Response) => void;
    const old = new Promise<Response>((resolve) => {
      finishOld = resolve;
    });
    const fetch = vi.fn().mockReturnValueOnce(old).mockResolvedValue(new Response('new'));
    vi.stubGlobal('fetch', fetch);
    const first = app.request('/api/v1/web-shell/signin');
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(await (await app.request('/api/v1/web-shell/signin')).text()).toBe('new');
    finishOld(new Response('old'));
    expect(await (await first).text()).toBe('old');
    fetch.mockRejectedValueOnce(new Error('unavailable'));
    expect(await (await app.request('/api/v1/web-shell/signin')).text()).toBe('new');
  });

  it('uses a shell cached while a concurrent fetch fails', async () => {
    const { app } = await makeApp(makeDeps());
    let fail!: (error: Error) => void;
    const pending = new Promise<Response>((_resolve, reject) => {
      fail = reject;
    });
    const fetch = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(new Response('new'));
    vi.stubGlobal('fetch', fetch);
    const first = app.request('/api/v1/web-shell/signin');
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(await (await app.request('/api/v1/web-shell/signin')).text()).toBe('new');
    fail(new Error('unavailable'));
    expect(await (await first).text()).toBe('new');
  });

  it('fails closed if the app shell cannot be fetched', async () => {
    const deps = makeDeps();
    installUsers(deps, [creator]);
    const { app } = await makeApp(deps);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('unavailable')));
    const response = await app.request('/api/v1/web-shell/new', { headers: asUser(creator.userId) });
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});
