import { afterEach, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app/app.js';
import operatorRoutes, { prefix } from '../../src/operator/routes.js';
import { ids, insertBuild, setup } from '../release-fixtures.js';
import { INTERNAL_TOKEN } from '../helpers.js';

const fixture = () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  const app = createApp(deps);
  app.route(prefix, operatorRoutes);
  return { app, deps };
};
const path = `${prefix}/games/castle-game/builds/${ids.build}/files/assets/Caf%C3%A9%20art.png`;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('issues an old operator URL only in rollout compatibility mode', async () => {
  const { app, deps } = fixture();
  const access = `${prefix}/games/castle-game/builds/${ids.build}/access`;
  const headers = { 'x-ogm-internal': INTERNAL_TOKEN };
  expect((await app.request(access, { method: 'POST', headers })).status).toBe(404);
  deps.config.allowLegacyFrameAssets = true;
  expect((await app.request(access, { method: 'POST' })).status).toBe(401);
  const response = await app.request(access, { method: 'POST', headers });
  expect(response.status).toBe(200);
  const { grant, url } = (await response.json()) as { grant: string; url: string };
  expect(url).toBe(`${deps.config.gamesOrigin}/d/${ids.game}/${ids.build}/${grant}/`);
});

it('requires an operator credential on every read and forwards an isolated header proof', async () => {
  const { app, deps } = fixture();
  const fetch = vi
    .fn()
    .mockResolvedValue(new Response('bytes', { headers: { 'content-type': 'image/png', 'content-length': '5' } }));
  vi.stubGlobal('fetch', fetch);
  expect((await app.request(path)).status).toBe(401);
  const response = await app.request(path, { headers: { 'x-ogm-internal': INTERNAL_TOKEN } });
  expect(response.status).toBe(200);
  expect(await response.text()).toBe('bytes');
  expect(response.headers.get('content-type')).toBe('application/octet-stream');
  expect(response.headers.get('x-ogm-asset-content-type')).toBe('image/png');
  expect(response.headers.get('content-disposition')).toBe('attachment');
  expect(response.headers.get('cache-control')).toBe('no-store');
  const [target, init] = fetch.mock.calls[0]!;
  expect(target.href).toBe(`https://games.example.test/h/${ids.game}/${ids.build}/assets/Caf%C3%A9%20art.png`);
  expect(init.headers.get('x-ogm-artifact-proof')).toMatch(/^\d+\./u);
  expect(init.headers.get('x-ogm-internal')).toBeNull();
  expect(target.href).not.toContain(INTERNAL_TOKEN);
  deps.config.internalToken = 'changed';
  expect((await app.request(path, { headers: { 'x-ogm-internal': INTERNAL_TOKEN } })).status).toBe(401);
  expect(fetch).toHaveBeenCalledOnce();
});

it('rejects browser requests, wrong or untested builds, and encoded path separators', async () => {
  const { app, deps } = fixture();
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const headers = { 'x-ogm-internal': INTERNAL_TOKEN };
  expect((await app.request(path, { headers: { ...headers, origin: 'https://app.example.test' } })).status).toBe(404);
  expect((await app.request(path, { headers: { ...headers, 'sec-fetch-site': 'same-origin' } })).status).toBe(404);
  expect((await app.request(path.replace(ids.build, 'missing'), { headers })).status).toBe(404);
  expect((await app.request(path.replace('assets/Caf%C3%A9%20art.png', 'assets/a%2Fb.png'), { headers })).status).toBe(
    404,
  );
  deps.sqlite.prepare('UPDATE builds SET status = ? WHERE id = ?').run('failed', ids.build);
  expect((await app.request(path, { headers })).status).toBe(404);
  expect(fetch).not.toHaveBeenCalled();
});

it('forwards authoritative missing results and rechecks the operator credential', async () => {
  const { app, deps } = fixture();
  const missing = () => new Response(null, { status: 404, headers: { 'x-ogm-artifact-status': 'missing' } });
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockImplementationOnce(missing)
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockImplementationOnce(() => {
        deps.config.internalToken = 'changed';
        return missing();
      }),
  );
  const headers = { 'x-ogm-internal': INTERNAL_TOKEN };
  const authoritative = await app.request(path, { headers });
  expect(authoritative.status).toBe(404);
  expect(authoritative.headers.get('x-ogm-artifact-status')).toBe('missing');
  expect(authoritative.headers.get('cache-control')).toBe('no-store');

  const ambiguous = await app.request(path, { headers });
  expect(ambiguous.status).toBe(404);
  expect(ambiguous.headers.get('x-ogm-artifact-status')).toBeNull();

  const revoked = await app.request(path, { headers });
  expect(revoked.status).toBe(401);
  expect(revoked.headers.get('x-ogm-artifact-status')).toBeNull();
});

it('forwards HEAD and ranges, and drops encoded content lengths', async () => {
  const { app } = fixture();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 200, headers: { 'content-length': '123' } }))
    .mockResolvedValueOnce(
      new Response('abc', {
        status: 206,
        headers: { 'content-range': 'bytes 0-2/123', 'content-length': '3', 'content-encoding': 'gzip' },
      }),
    );
  vi.stubGlobal('fetch', fetch);
  const headers = { 'x-ogm-internal': INTERNAL_TOKEN, range: 'bytes=0-2' };
  const head = await app.request(path, { method: 'HEAD', headers });
  expect(head.status).toBe(200);
  expect(head.headers.get('content-length')).toBe('123');
  expect(fetch.mock.calls[0]![1].method).toBe('HEAD');
  const partial = await app.request(path, { headers });
  expect(partial.status).toBe(206);
  expect(partial.headers.get('content-range')).toBe('bytes 0-2/123');
  expect(partial.headers.get('content-length')).toBeNull();
  expect(fetch.mock.calls[1]![1].headers.get('range')).toBe('bytes=0-2');
});
