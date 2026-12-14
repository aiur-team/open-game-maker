import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app/app.js';
import routes from '../src/artifacts/routes.js';
import { invalidateArtifactGrants } from '../src/artifacts/session-grants.js';
import { ids, insertBuild, setup } from './release-fixtures.js';

it('binds an opaque frame to its session, build and revocation epochs', async () => {
  const { deps, source } = setup();
  deps.config.previewOrigins = ['https://preview.example.test'];
  deps.config.appOrigin = 'https://app.example.test/';
  const build = 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ';
  insertBuild(deps, source, { id: build });
  let signedIn = true;
  deps.registry.principalResolvers = [
    async (c) => {
      const session = /(?:^|;\s*)session=([^;]+)/u.exec(c.req.header('cookie') ?? '')?.[1];
      if (session) c.set('sessionId', session);
      return signedIn && session
        ? { kind: 'user', userId: ids.user, displayName: 'Owner', platformRole: 'none', capability: 'creator' }
        : null;
    },
  ];
  const app = createApp(deps);
  app.route('/api/v1/artifacts', routes);
  const fetch = vi.fn(async () => new Response('bytes', { headers: { 'x-ogm-transformed-integrity': 'identity' } }));
  vi.stubGlobal('fetch', fetch);
  let now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  try {
    const id = 'a'.repeat(32);
    const binding = '/api/v1/artifacts/frame-bindings';
    const headers = {
      cookie: 'session=first',
      'sec-fetch-site': 'same-origin',
      'x-ogm-artifact-request': '1',
      'content-type': 'application/json',
    };
    const body = JSON.stringify({ id, kind: 'build', game: ids.game, build });
    expect(
      (
        await app.request(binding, {
          method: 'POST',
          headers: { ...headers, origin: 'https://app.example.test' },
          body: body.replace(id, 'e'.repeat(32)),
        })
      ).status,
    ).toBe(200);
    expect(
      (await app.request(binding, { method: 'POST', headers: { ...headers, 'sec-fetch-site': 'cross-site' }, body }))
        .status,
    ).toBe(404);
    const registration = await app.request(binding, { method: 'POST', headers, body });
    expect(registration.status).toBe(200);
    const { binding: token } = (await registration.json()) as { binding: string };
    const path = `/api/v1/artifacts/bytes/${ids.game}/${build}/game.js`;
    const frameHeaders = { ...headers, 'x-ogm-frame-binding': token };
    const denied = await app.request(path, { headers });
    expect(denied.status).toBe(404);
    expect(denied.headers.get('cache-control')).toBe('no-store');
    expect((await app.request(path, { headers: frameHeaders })).status).toBe(200);
    expect(
      (await app.request(path, { headers: { ...frameHeaders, origin: 'https://preview.example.test' } })).status,
    ).toBe(200);
    expect(
      (await app.request(path, { headers: { ...frameHeaders, origin: 'https://attacker.example.test' } })).status,
    ).toBe(404);
    const previewRegistration = await app.request(binding, {
      method: 'POST',
      headers: { ...headers, origin: 'https://preview.example.test' },
      body: body.replace(id, 'd'.repeat(32)),
    });
    expect(previewRegistration.status).toBe(200);
    expect(
      (await app.request(path, { headers: { ...frameHeaders, cookie: 'other=value; session=first' } })).status,
    ).toBe(200);
    expect((await app.request(path, { headers: { ...frameHeaders, cookie: 'session=other' } })).status).toBe(404);
    const restarted = createApp({ ...deps });
    restarted.route('/api/v1/artifacts', routes);
    expect((await restarted.request(path, { headers: frameHeaders })).status).toBe(200);
    now -= 100;
    expect((await app.request(path, { headers: frameHeaders })).status).toBe(200);
    now += 100 + 12 * 60 * 60 * 1000 + 1;
    expect((await app.request(path, { headers: frameHeaders })).status).toBe(404);
    const refreshed = await app.request(`${binding}/renew`, { method: 'POST', headers: frameHeaders });
    expect(refreshed.status).toBe(200);
    const { binding: refreshedToken } = (await refreshed.json()) as { binding: string };
    const refreshedHeaders = { ...frameHeaders, 'x-ogm-frame-binding': refreshedToken };
    expect((await app.request(path, { headers: refreshedHeaders })).status).toBe(200);
    expect((await app.request(path.replace(build, 'other'), { headers: frameHeaders })).status).toBe(404);
    invalidateArtifactGrants(deps.db, 'user', ids.user);
    expect((await app.request(path, { headers: refreshedHeaders })).status).toBe(404);
    expect((await app.request(`${binding}/renew`, { method: 'POST', headers: refreshedHeaders })).status).toBe(404);
    const newId = 'b'.repeat(32);
    const next = await app.request(binding, { method: 'POST', headers, body: body.replace(id, newId) });
    expect(next.status).toBe(200);
    const { binding: nextToken } = (await next.json()) as { binding: string };
    signedIn = false;
    expect((await app.request(path, { headers: { ...frameHeaders, 'x-ogm-frame-binding': nextToken } })).status).toBe(
      404,
    );
    expect(fetch).toHaveBeenCalledTimes(6);
  } finally {
    clock.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('allows a QA user to register a read-only draft frame', async () => {
  const { deps, source } = setup();
  const build = 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ';
  insertBuild(deps, source, { id: build });
  deps.registry.principalResolvers = [
    async (c) => {
      c.set('sessionId', 'qa-session');
      return { kind: 'user', userId: ids.user, displayName: 'QA', platformRole: 'qa', capability: 'creator' };
    },
  ];
  const app = createApp(deps);
  app.route('/api/v1/artifacts', routes);
  const response = await app.request('/api/v1/artifacts/frame-bindings', {
    method: 'POST',
    headers: { 'x-ogm-artifact-request': '1', 'sec-fetch-site': 'same-origin' },
    body: JSON.stringify({ id: 'c'.repeat(32), kind: 'build', game: ids.game, build }),
  });
  expect(response.status).toBe(200);
  const access = await app.request('/api/v1/artifacts/access', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ gameId: ids.game, buildId: build }),
  });
  expect(access.status).toBe(200);
  expect(await access.json()).toEqual({ allowed: true });
});
