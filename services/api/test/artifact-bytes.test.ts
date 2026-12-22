import { createHash } from 'node:crypto';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { Hono } from 'hono';
import { afterEach, expect, it, vi } from 'vitest';
import type { ApiBindings } from '../src/app/types.js';
import { authorizedGrant } from '../src/artifacts/authorized-grant.js';
import { artifactBytes } from '../src/artifacts/artifact-bytes.js';

vi.mock('../src/artifacts/authorized-grant.js', () => ({ authorizedGrant: vi.fn() }));
vi.mock('../src/artifacts/frame-bindings.js', () => ({ matchingFrameBinding: () => ({}) }));
const app = new Hono<ApiBindings>();
app.use('*', async (c, next) => {
  c.set('deps', {
    config: { gamesOrigin: 'https://games.example.test', artifactProofSecret: 'test-artifact-proof-secret' },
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
app.on(['GET', 'HEAD'], '/api/v1/artifacts/bytes/*', artifactBytes);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('fetches bytes through the games host with the grant in a header', async () => {
  const fetch = vi.fn().mockResolvedValue(
    new Response('code', {
      headers: { 'content-type': 'text/javascript', 'x-ogm-transformed-integrity': 'identity' },
    }),
  );
  vi.stubGlobal('fetch', fetch);
  vi.mocked(authorizedGrant).mockResolvedValue(true);
  const response = await app.request('/api/v1/artifacts/bytes/game/build/assets/main.js', {
    headers: { 'sec-fetch-site': 'same-origin', 'x-ogm-artifact-request': '1' },
  });
  expect(response.status).toBe(200);
  expect(await response.text()).toBe('code');
  expect(response.headers.get('content-type')).toBe('application/octet-stream');
  expect(response.headers.get('x-ogm-asset-content-type')).toBe('text/javascript');
  expect(response.headers.get('content-disposition')).toBe('attachment');
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(fetch.mock.calls[0]![0].href).toBe('https://games.example.test/h/game/build/assets/main.js');
  expect(fetch.mock.calls[0]![1].headers.get('x-ogm-artifact-proof')).toMatch(/^\d+\./u);
});

it('forwards the upstream length only when the body is not decompressed', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      new Response('asset', { headers: { 'content-length': '5', 'x-ogm-transformed-integrity': 'identity' } }),
    )
    .mockResolvedValueOnce(
      new Response('asset', {
        headers: { 'content-length': '3', 'content-encoding': 'gzip', 'x-ogm-transformed-integrity': 'identity' },
      }),
    );
  vi.stubGlobal('fetch', fetch);
  vi.mocked(authorizedGrant).mockResolvedValue(true);
  const headers = { 'x-ogm-artifact-request': '1' };
  const first = await app.request('/api/v1/artifacts/bytes/game/build/file.bin', { headers });
  const second = await app.request('/api/v1/artifacts/bytes/game/build/file.bin', { headers });
  expect(first.headers.get('content-length')).toBe('5');
  expect(second.headers.get('content-length')).toBeNull();
});

it('forwards only well-formed transformed integrity metadata from the games host', async () => {
  const hash = (algorithm: 'sha256' | 'sha384' | 'sha512', text: string) =>
    `${algorithm}-${createHash(algorithm).update(text).digest('base64')}`;
  const metadata = `${hash('sha256', 'original')} ${hash('sha384', 'original')} ${hash('sha512', 'original')};${hash('sha256', 'rewritten')}`;
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response('rewritten', { headers: { 'x-ogm-transformed-integrity': metadata } }))
    .mockResolvedValueOnce(new Response('rewritten', { headers: { 'x-ogm-transformed-integrity': 'malformed' } }))
    .mockResolvedValueOnce(new Response('rewritten'));
  vi.stubGlobal('fetch', fetch);
  vi.mocked(authorizedGrant).mockResolvedValue(true);
  const headers = { 'x-ogm-artifact-request': '1', 'x-ogm-transformed-integrity': 'caller-forgery' };
  const first = await app.request('/api/v1/artifacts/bytes/game/build/file.js', { headers });
  expect(first.headers.get('x-ogm-transformed-integrity')).toBe(metadata);
  expect(fetch.mock.calls[0]![1].headers.has('x-ogm-transformed-integrity')).toBe(false);
  const invalid = await app.request('/api/v1/artifacts/bytes/game/build/file.js', { headers });
  expect(invalid.status).toBe(502);
  const missing = await app.request('/api/v1/artifacts/bytes/game/build/file.js', { headers });
  expect(missing.status).toBe(502);
});

it('denies cross-site callers and revoked sessions without fetching', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  vi.mocked(authorizedGrant).mockResolvedValue(false);
  expect(
    (
      await app.request('/api/v1/artifacts/bytes/game/build/file.js', {
        headers: { 'sec-fetch-site': 'cross-site', 'x-ogm-artifact-request': '1' },
      })
    ).status,
  ).toBe(404);
  expect(
    (
      await app.request('/api/v1/artifacts/bytes/game/build/file.js', {
        headers: { 'sec-fetch-site': 'same-origin', 'x-ogm-artifact-request': '1' },
      })
    ).status,
  ).toBe(404);
  expect(fetch).not.toHaveBeenCalled();
});

it('forwards a host-attested missing file only while the build is still authorized', async () => {
  const response = () => new Response(null, { status: 404, headers: { 'x-ogm-artifact-status': 'missing' } });
  vi.stubGlobal('fetch', vi.fn().mockImplementationOnce(response).mockImplementationOnce(response));
  vi.mocked(authorizedGrant).mockResolvedValueOnce(true).mockResolvedValueOnce(true);
  vi.mocked(authorizedGrant).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  const headers = { 'x-ogm-artifact-request': '1' };
  const path = '/api/v1/artifacts/bytes/game/build/file.js';
  const missing = await app.request(path, { headers });
  expect(missing.status).toBe(404);
  expect(missing.headers.get('x-ogm-artifact-status')).toBe('missing');
  expect(missing.headers.get('cache-control')).toBe('no-store');

  const revoked = await app.request(path, { headers });
  expect(revoked.status).toBe(404);
  expect(revoked.headers.get('x-ogm-artifact-status')).toBeNull();
});

it('does not abort the response body after the header timeout', async () => {
  vi.useFakeTimers();
  try {
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: URL, init: RequestInit) => {
        signal = init.signal as AbortSignal;
        return new Response('large asset', { headers: { 'x-ogm-transformed-integrity': 'identity' } });
      }),
    );
    vi.mocked(authorizedGrant).mockResolvedValue(true);
    const response = await app.request('/api/v1/artifacts/bytes/game/build/file.bin', {
      headers: { 'sec-fetch-site': 'same-origin', 'x-ogm-artifact-request': '1' },
    });
    await vi.advanceTimersByTimeAsync(31_000);
    expect(signal?.aborted).toBe(false);
    expect(await response.text()).toBe('large asset');
  } finally {
    vi.useRealTimers();
  }
});

it('accepts safe encoded paths and forwards only supported boot parameters', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(new Response('asset', { headers: { 'x-ogm-transformed-integrity': 'identity' } }));
  vi.stubGlobal('fetch', fetch);
  vi.mocked(authorizedGrant).mockResolvedValue(true);
  const headers = { 'x-ogm-artifact-request': '1' };
  expect(
    (await app.request('/api/v1/artifacts/bytes/game/build/assets/caf%C3%A9%20theme.ogg', { headers })).status,
  ).toBe(200);
  expect(fetch.mock.calls[0]![0].pathname).toBe('/h/game/build/assets/caf%C3%A9%20theme.ogg');
  expect(
    (
      await app.request('/api/v1/artifacts/bytes/game/build/index.html?frameObserver=2&entryAudio=hold&other=secret', {
        headers,
      })
    ).status,
  ).toBe(200);
  expect(fetch.mock.calls[1]![0].search).toBe('?frameObserver=2&entryAudio=hold');
  expect((await app.request('/api/v1/artifacts/bytes/game/build/assets/a%2Fb', { headers })).status).toBe(404);
  expect(
    (
      await app.request('/api/v1/artifacts/bytes/game/build/file.js', {
        headers: { ...headers, origin: 'https://attacker.test' },
      })
    ).status,
  ).toBe(404);
});

it('packs game code and data for the wire, and leaves packed media, parts and errors as they are', async () => {
  const code = 'export const tile = "grass";\n'.repeat(4_000);
  const upstream = (status = 200) =>
    new Response(code, {
      status,
      headers: { 'content-length': String(code.length), 'x-ogm-transformed-integrity': 'identity' },
    });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: URL, init: RequestInit) => upstream(new Headers(init.headers).has('range') ? 206 : 200)),
  );
  vi.mocked(authorizedGrant).mockResolvedValue(true);
  const read = (file: string, headers: Record<string, string> = {}) =>
    app.request(`/api/v1/artifacts/bytes/game/build/${file}`, {
      headers: { 'x-ogm-artifact-request': '1', ...headers },
    });

  const br = await read('assets/main.js', { 'accept-encoding': 'gzip, deflate, br' });
  const packed = Buffer.from(await br.arrayBuffer());
  expect(br.headers.get('content-encoding')).toBe('br');
  expect(br.headers.get('content-length')).toBeNull();
  expect(br.headers.get('vary')).toContain('Accept-Encoding');
  expect(br.headers.get('cache-control')).toBe('no-store');
  expect(packed.length).toBeLessThan(code.length / 10);
  expect(brotliDecompressSync(packed).toString()).toBe(code);

  const gzip = await read('assets/manifest.json', { 'accept-encoding': 'gzip, br;q=0' });
  expect(gzip.headers.get('content-encoding')).toBe('gzip');
  expect(gunzipSync(Buffer.from(await gzip.arrayBuffer())).toString()).toBe(code);

  for (const plain of [
    await read('assets/main.js'),
    await read('a/hit.mp3', { 'accept-encoding': 'br' }),
    await read('assets/main.js', { 'accept-encoding': 'br', range: 'bytes=0-9' }),
  ]) {
    expect(plain.headers.get('content-encoding')).toBeNull();
    expect(await plain.text()).toBe(code);
  }
});

it('answers several files at once, each authorized as if asked for alone', async () => {
  const files: Record<string, string> = {
    'media/a b.webp': 'first',
    'a/two.mp3': 'second',
    'a/private.webp': 'secret',
  };
  const fetch = vi.fn(async (url: URL) => {
    const text = files[decodeURIComponent(url.pathname.slice('/h/game/build/'.length))];
    return text === undefined
      ? new Response('no', { status: 404, headers: { 'x-ogm-artifact-status': 'missing' } })
      : new Response(text, {
          headers: {
            'content-type': 'image/webp',
            'content-length': String(text.length),
            'x-ogm-transformed-integrity': 'identity',
          },
        });
  });
  vi.stubGlobal('fetch', fetch);
  vi.mocked(authorizedGrant).mockResolvedValue(true);
  const url = `/api/v1/artifacts/bytes/game/build/media/a%20b.webp?more=${encodeURIComponent('a/two.mp3,a/gone.webp,../../other/build/x.webp')}`;
  const headers = { 'x-ogm-artifact-request': '1' };
  const response = await app.request(url, { headers });
  expect(response.headers.get('x-ogm-asset-content-type')).toBe('application/x-ogm-files');
  expect(response.headers.get('cache-control')).toBe('no-store');
  const [head, body] = (await response.text()).split('\n');
  expect(JSON.parse(head!)).toEqual([
    { path: 'media/a%20b.webp', size: 5, type: 'image/webp' },
    { path: 'a/two.mp3', size: 6, type: 'image/webp' },
  ]);
  expect(body).toBe('firstsecond');
  // Before and after each read; the path that leaves the build is refused before either.
  expect(authorizedGrant).toHaveBeenCalledTimes(6);
  expect(fetch).toHaveBeenCalledTimes(3);

  vi.mocked(authorizedGrant).mockReset().mockResolvedValueOnce(true).mockResolvedValue(false);
  expect((await app.request(url, { headers })).status).toBe(404);
  expect((await app.request(url)).status).toBe(404);
});
