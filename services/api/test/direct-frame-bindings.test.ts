import { expect, it, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import artifacts from '../src/artifacts/routes.js';
import { ids, insertBuild, setup } from './release-fixtures.js';

it('uses the same session-bound proof for a sibling app and keeps raw bytes unreadable by other origins', async () => {
  const { deps, source } = setup();
  const buildId = 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ';
  insertBuild(deps, source, { id: buildId });
  const origin = 'https://api.example.test';
  deps.config.publicApiOrigin = origin;
  deps.registry.principalResolvers = [
    async (c) => {
      if (c.req.header('cookie') !== 'session=owner') return null;
      c.set('sessionId', 'fixture-session');
      return { kind: 'user', userId: ids.user, displayName: 'Owner', platformRole: 'none', capability: 'creator' };
    },
  ];
  const app = createApp(deps).route('/api/v1/artifacts', artifacts);
  const headers = {
    origin: deps.config.appOrigin,
    cookie: 'session=owner',
    'content-type': 'application/json',
    'sec-fetch-site': 'same-site',
    'x-ogm-artifact-request': '1',
  };
  const endpoint = `${origin}/api/v1/artifacts/frame-bindings`;
  const registration = await app.request(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({ id: 'c'.repeat(32), kind: 'build', game: ids.game, build: buildId }),
  });
  expect(registration.status).toBe(200);
  const { binding } = (await registration.json()) as { binding: string };
  const bound = { ...headers, 'x-ogm-frame-binding': binding };
  const renew = await app.request(`${endpoint}/renew`, { method: 'POST', headers: bound });
  expect(renew.status).toBe(200);
  const gameAsset = `${origin}/api/v1/artifacts/bytes/${ids.game}/${buildId}/main.js`;

  const upstream = vi.fn(
    async () =>
      new Response('asset', {
        headers: { 'content-type': 'text/javascript', 'x-ogm-transformed-integrity': 'identity' },
      }),
  );
  vi.stubGlobal('fetch', upstream);
  try {
    const response = await app.request(gameAsset, { headers: bound });
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe(deps.config.appOrigin);
    expect(response.headers.get('access-control-expose-headers')).toContain('x-ogm-transformed-integrity');
    expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    expect(response.headers.get('content-disposition')).toBe('attachment');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await response.text()).toBe('asset');

    for (const candidate of [
      { ...bound, origin: 'null' },
      { ...bound, origin: 'https://games.example.test' },
      { ...bound, origin: '' },
      { ...bound, cookie: '' },
      headers,
    ])
      expect((await app.request(gameAsset, { headers: candidate })).status).toBe(404);
    expect(upstream).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
