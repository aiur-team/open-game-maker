import { Hono } from 'hono';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { mediaProxy } from '../src/artifacts/media-proxy.js';
import type { ApiBindings } from '../src/app/types.js';
import { authorizedGrant } from '../src/artifacts/authorized-grant.js';
import sharp from 'sharp';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

vi.mock('../src/artifacts/authorized-grant.js', () => ({ authorizedGrant: vi.fn() }));
vi.mock('../src/artifacts/current-session.js', () => ({ currentArtifactSession: () => true }));
vi.mock('../src/artifacts/session-grants.js', () => ({ artifactEpoch: () => 'unchanged' }));

const pictureRoot = mkdtempSync(join(tmpdir(), 'media-proxy-'));
afterAll(() => rmSync(pictureRoot, { recursive: true, force: true }));
vi.mock('sharp', async (original) => {
  const actual = (await original<{ default: typeof sharp }>()).default;
  return { default: Object.assign(vi.fn(actual), actual) };
});
const app = new Hono<ApiBindings>();
app.use('*', async (c, next) => {
  c.set('deps', {
    config: {
      appOrigin: 'https://app.example.test',
      publicApiOrigin: 'https://api.example.test',
      gamesOrigin: 'https://games.example.test',
      artifactProofSecret: 'fixture-proof',
      gamesRoot: pictureRoot,
    },
  } as ApiBindings['Variables']['deps']);
  c.set('principal', {
    kind: 'user',
    userId: 'user',
    displayName: 'Player',
    platformRole: 'none',
    capability: 'player',
  });
  await next();
});
app.on(['GET', 'HEAD'], '/api/v1/artifacts/media/*', mediaProxy);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  rmSync(join(pictureRoot, '.made-pictures'), { recursive: true, force: true });
});

it('streams game media through the configured host with a proof header and range intact', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(new Response('part', { status: 206, headers: { 'content-range': 'bytes 0-3/8' } }));
  vi.stubGlobal('fetch', fetch);
  vi.mocked(authorizedGrant).mockResolvedValue(true);
  const path = '/d/game/build/media/trailer.mp4';
  const response = await app.request(`/api/v1/artifacts/media${path}`, { headers: { range: 'bytes=0-3' } });
  expect(response.status).toBe(206);
  expect(await response.text()).toBe('part');
  expect(response.headers.get('content-range')).toBe('bytes 0-3/8');
  expect(response.headers.get('content-security-policy')).toContain('sandbox');
  expect(fetch.mock.calls[0]![0].href).toBe('https://games.example.test/h/game/build/media/trailer.mp4');
  expect(fetch.mock.calls[0]![1].headers.get('x-ogm-artifact-proof')).toMatch(/^\d+\./u);
  expect(fetch.mock.calls[0]![1].headers.get('range')).toBe('bytes=0-3');
});

// #3356: card variants and loading music were no-store, so every open of a game downloaded them again. The browser
// now keeps them for an hour, then asks again, so a revoked viewer is refused rather than served from the cache.
it("lets the browser keep a complete build's media while revalidation still passes the access check", async () => {
  const fetch = vi.fn().mockImplementation(async () => new Response('png'));
  vi.stubGlobal('fetch', fetch);
  vi.mocked(authorizedGrant).mockResolvedValue(true);
  const path = `/api/v1/artifacts/media/d/game/build/media/ogm-variants/${'a'.repeat(64)}.png`;
  const response = await app.request(path);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, max-age=3600');
  const tag = response.headers.get('etag')!;
  expect(tag).toBe(`"build/media/ogm-variants/${'a'.repeat(64)}.png"`);

  const unchanged = await app.request(path, { headers: { 'if-none-match': tag } });
  expect([unchanged.status, await unchanged.text()]).toEqual([304, '']);
  expect(fetch).toHaveBeenCalledTimes(1);

  vi.mocked(authorizedGrant).mockResolvedValue(false);
  expect((await app.request(path, { headers: { 'if-none-match': tag } })).status).toBe(404);
});

it('rejects executable paths and upstream redirects', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(new Response(null, { status: 302, headers: { location: 'https://elsewhere.test' } }));
  vi.stubGlobal('fetch', fetch);
  vi.mocked(authorizedGrant).mockResolvedValue(true);
  expect((await app.request('/api/v1/artifacts/media/d/game/build/game.js')).status).toBe(404);
  expect(fetch).not.toHaveBeenCalled();
  expect((await app.request('/api/v1/artifacts/media/d/game/build/media/cover.png')).status).toBe(404);
  expect(fetch.mock.calls[0]![1].redirect).toBe('manual');
});

it('permits the app’s passive poster request and restricts it to image media and the exact referrer', async () => {
  const upstream = vi.fn(async () => new Response('image'));
  vi.stubGlobal('fetch', upstream);
  vi.mocked(authorizedGrant).mockResolvedValue(true);
  const path = 'https://api.example.test/api/v1/artifacts/media/d/game/build/media/cover.png';
  const headers = {
    'sec-fetch-site': 'same-site',
    'sec-fetch-mode': 'no-cors',
    'sec-fetch-dest': 'image',
    referer: 'https://app.example.test/games',
  };
  const approved = await app.request(path, { headers });
  expect(approved.status).toBe(200);
  expect(approved.headers.get('cross-origin-resource-policy')).toBe('same-site');
  for (const rejected of [
    { ...headers, referer: 'https://games.example.test/' },
    { ...headers, 'sec-fetch-dest': 'empty' },
    { ...headers, origin: 'null' },
  ]) {
    expect((await app.request(path, { headers: rejected })).status).toBe(404);
  }
  expect((await app.request(path.replace('.png', '.mp4'), { headers })).status).toBe(404);
  expect(upstream).toHaveBeenCalledOnce();
});

it('rejects file extensions that are inherited properties of the media type table', async () => {
  const fetch = vi.fn(async () => new Response('non-media bytes'));
  vi.stubGlobal('fetch', fetch);
  vi.mocked(authorizedGrant).mockResolvedValue(true);
  for (const extension of ['constructor', '__proto__']) {
    const response = await app.request(`/api/v1/artifacts/media/d/game/build/art/file.${extension}`);
    expect(response.status).toBe(404);
  }
  expect(fetch).not.toHaveBeenCalled();
});

it('accepts encoded image names while rejecting encoded separators and control characters', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response('image'));
  vi.stubGlobal('fetch', fetch);
  vi.mocked(authorizedGrant).mockResolvedValue(true);
  const response = await app.request('/api/v1/artifacts/media/d/game/build/art/Caf%C3%A9%20Wall.PNG');
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('image/png');
  expect(fetch.mock.calls[0]![0].pathname).toBe('/h/game/build/art/Caf%C3%A9%20Wall.PNG');
  expect((await app.request('/api/v1/artifacts/media/d/game/build/art/a%2Fb.png')).status).toBe(404);
  for (const control of ['%00', '%1f', '%7f'])
    expect((await app.request(`/api/v1/artifacts/media/d/game/build/art/a${control}b.png`)).status).toBe(404);
  expect(fetch).toHaveBeenCalledOnce();
});

it('does not turn an upstream grant denial into media access', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not found', { status: 404 })));
  vi.mocked(authorizedGrant).mockResolvedValue(true);
  const path = '/d/game/build/media/cover.png';
  const response = await app.request(`/api/v1/artifacts/media${path}`);
  expect(response.status).toBe(404);
});

it('preserves an upstream temporary authorization failure without exposing its body', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('private upstream details', { status: 503 })));
  vi.mocked(authorizedGrant).mockResolvedValue(true);
  const response = await app.request('/api/v1/artifacts/media/d/game/build/media/cover.png');
  expect(response.status).toBe(503);
  expect(response.headers.get('retry-after')).toBe('1');
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('access-control-allow-origin')).toBeNull();
  expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin');
  expect(await response.text()).not.toContain('private upstream details');
});

it('does not fetch media after session access is revoked', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  vi.mocked(authorizedGrant).mockResolvedValue(false);
  expect((await app.request('/api/v1/artifacts/media/d/game/build/media/cover.png')).status).toBe(404);
  expect(fetch).not.toHaveBeenCalled();
});

it('bounds a legacy loading PNG without caching or forwarding a range', async () => {
  const original = await sharp({ create: { width: 1440, height: 2560, channels: 3, background: '#346789' } })
    .png()
    .toBuffer();
  const fetch = vi.fn().mockResolvedValue(new Response(new Uint8Array(original), { status: 200 }));
  vi.stubGlobal('fetch', fetch);
  vi.mocked(authorizedGrant).mockResolvedValue(true);
  const response = await app.request('/api/v1/artifacts/media/d/game/build/media/loading.png?loadingPreview=1', {
    headers: { range: 'bytes=0-100' },
  });
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('image/webp');
  expect(response.headers.get('cache-control')).toBe('private, max-age=3600');
  expect(response.headers.get('etag')).toBe('"build/media/loading.png?loadingPreview"');
  expect(fetch.mock.calls[0]![1].headers.has('range')).toBe(false);
  const output = Buffer.from(await response.arrayBuffer());
  expect(output.length).toBeLessThanOrEqual(300_000);
  const metadata = await sharp(output).metadata();
  expect(Math.max(metadata.width!, metadata.height!)).toBeLessThanOrEqual(960);
  expect(metadata.format).toBe('webp');
});

it('queues simultaneous legacy loading-art conversions instead of dropping one', async () => {
  const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#123456' } })
    .png()
    .toBuffer();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(new Uint8Array(png))),
  );
  vi.mocked(authorizedGrant).mockResolvedValue(true);
  const responses = await Promise.all(
    [1, 2, 3].map(() => app.request('/api/v1/artifacts/media/d/game/build/media/loading.png?loadingPreview=1')),
  );
  expect(responses.map(({ status }) => status)).toEqual([200, 200, 200]);
});

const loading = '/api/v1/artifacts/media/d/private-game/build/media/loading.png?loadingPreview=1';
const square = (background: string) =>
  sharp({ create: { width: 64, height: 64, channels: 3, background } })
    .png()
    .toBuffer();

// #3900: the same loading picture was converted again for every player who opened the game.
it('converts a loading picture once, and hands the copy only to who may read the original', async () => {
  const [red, blue] = [await square('#ff0000'), await square('#0000ff')];
  let original = red;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(new Uint8Array(original))),
  );
  vi.mocked(authorizedGrant).mockResolvedValue(true);
  const converted = vi.mocked(sharp);
  converted.mockClear();
  const together = await Promise.all([1, 2].map(() => app.request(loading)));
  const later = await app.request(loading);
  const bodies = await Promise.all([...together, later].map((response) => response.arrayBuffer()));
  expect(new Set(bodies.map((body) => Buffer.from(body).toString('base64'))).size).toBe(1);
  expect(converted).toHaveBeenCalledTimes(1);
  expect(readdirSync(join(pictureRoot, '.made-pictures'))).toHaveLength(1);

  // A kept copy changes nothing about who is let in: the original must be readable first.
  vi.mocked(authorizedGrant).mockResolvedValue(false);
  expect((await app.request(loading)).status).toBe(404);

  // Another original at the same address is another picture, never the kept one.
  vi.mocked(authorizedGrant).mockResolvedValue(true);
  original = blue;
  const other = Buffer.from(await (await app.request(loading)).arrayBuffer());
  expect((await sharp(other).stats()).channels[2]!.mean).toBe(255);
});
