import { once } from 'node:events';
import { serve } from '@hono/node-server';
import { PRIVATE_CATALOGUE_TILE_MARKER } from '@ogm/contracts';
import { afterEach, expect, it, vi } from 'vitest';

import { createCommitApp } from '../../commit/src/server.js';
import { contextWith, fakeRequest } from '../../commit/test/helpers.js';
import { supportsPrivateTiles } from '../src/catalog/private-tile-capability.js';

afterEach(() => vi.unstubAllGlobals());

it('coalesces a burst but checks the running service again after it changes', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ privateTileMarker: PRIVATE_CATALOGUE_TILE_MARKER }), { status: 200 }),
    );
  fetch.mockResolvedValueOnce(new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', fetch);
  expect(
    await Promise.all([
      supportsPrivateTiles('http://127.0.0.1:4301', 'secret'),
      supportsPrivateTiles('http://127.0.0.1:4301', 'secret'),
    ]),
  ).toEqual([true, true]);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(await supportsPrivateTiles('http://127.0.0.1:4301', 'secret')).toBe(false);
  expect(await supportsPrivateTiles('https://example.test', 'secret')).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('checks the authenticated capability of the actual loopback commit endpoint', async () => {
  const token = 't'.repeat(32);
  const { request } = fakeRequest(() => ({}));
  const { repos, ...operations } = contextWith(request);
  const app = createCommitApp({
    serviceToken: token,
    repos,
    operations,
    audit: { async append() {} },
  });
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  try {
    if (!server.listening) await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing loopback listener');
    const url = `http://127.0.0.1:${address.port}`;
    expect(await supportsPrivateTiles(url, token)).toBe(true);
    expect(await supportsPrivateTiles(url, 'wrong')).toBe(false);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
