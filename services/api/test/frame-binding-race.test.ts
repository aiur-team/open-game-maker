import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app/app.js';
import routes from '../src/artifacts/routes.js';
import { authorizedGrant } from '../src/artifacts/authorized-grant.js';
import { invalidateArtifactGrants } from '../src/artifacts/session-grants.js';
import { ids, setup } from './release-fixtures.js';

vi.mock('../src/artifacts/authorized-grant.js', () => ({ authorizedGrant: vi.fn() }));

it('does not issue or use a frame proof when its epoch changes during authorization', async () => {
  const { deps } = setup();
  deps.registry.principalResolvers = [
    async (c) => {
      c.set('sessionId', 'session');
      return { kind: 'user', userId: ids.user, displayName: 'Owner', platformRole: 'none', capability: 'creator' };
    },
  ];
  const app = createApp(deps);
  app.route('/api/v1/artifacts', routes);
  const headers = { 'x-ogm-artifact-request': '1', 'sec-fetch-site': 'same-origin' };
  const body = JSON.stringify({ id: 'a'.repeat(32), kind: 'build', game: ids.game, build: 'build' });
  let release!: (value: boolean) => void;
  vi.mocked(authorizedGrant).mockImplementationOnce(() => new Promise<boolean>((resolve) => (release = resolve)));
  const pending = app.request('/api/v1/artifacts/frame-bindings', { method: 'POST', headers, body });
  await vi.waitFor(() => expect(authorizedGrant).toHaveBeenCalledOnce());
  invalidateArtifactGrants(deps.db, 'user', ids.user);
  release(true);
  expect((await pending).status).toBe(404);

  vi.mocked(authorizedGrant).mockResolvedValueOnce(true);
  const registered = await app.request('/api/v1/artifacts/frame-bindings', { method: 'POST', headers, body });
  expect(registered.status).toBe(200);
  const { binding } = (await registered.json()) as { binding: string };
  vi.mocked(authorizedGrant).mockImplementationOnce(() => new Promise<boolean>((resolve) => (release = resolve)));
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  try {
    const path = `/api/v1/artifacts/bytes/${ids.game}/build/game.js`;
    const bytes = app.request(path, { headers: { ...headers, 'x-ogm-frame-binding': binding } });
    await vi.waitFor(() => expect(authorizedGrant).toHaveBeenCalledTimes(3));
    invalidateArtifactGrants(deps.db, 'game', ids.game);
    release(true);
    expect((await bytes).status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
