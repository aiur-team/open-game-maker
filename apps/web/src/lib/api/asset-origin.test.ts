import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.restoreAllMocks();
});

const hex = 'a'.repeat(64);

// #3305: Netlify proxies /api and /auth for the public app but must never carry asset bytes; they come from the
// asset origin, which sees no app cookie, so media and blob URLs carry the session's signed pass instead.
it('sends JSON through the app proxy and every asset byte to the asset origin with its pass', async () => {
  vi.resetModules();
  vi.stubEnv('VITE_API_ORIGIN', '');
  vi.stubEnv('VITE_ASSET_ORIGIN', 'https://assets.example.test:8443');
  const fetcher = vi.fn(async () => Response.json({ pass: 'p.q', userId: 'u1', refreshInMs: 60_000 }));
  vi.stubGlobal('fetch', fetcher);
  const [{ refreshAssetPass }, { apiUrl, apiResourceUrl, apiMediaProps }, { blobUrl }] = await Promise.all([
    import('./asset-pass'),
    import('./origin'),
    import('../blob-url'),
  ]);

  expect(blobUrl(`sha256:${hex}`)).toBe(`https://assets.example.test:8443/blobs/sha256/${hex}`);
  await refreshAssetPass();
  expect(fetcher).toHaveBeenCalledWith(
    '/api/v1/artifacts/asset-pass',
    expect.objectContaining({ credentials: 'include' }),
  );

  expect(apiUrl('/api/v1/me')).toBe('/api/v1/me');
  expect(apiUrl('/api/v1/artifacts/frame-bindings')).toBe('/api/v1/artifacts/frame-bindings');
  expect(apiUrl('/api/v1/artifacts/bytes/g/b/')).toBe('https://assets.example.test:8443/api/v1/artifacts/bytes/g/b/');
  expect(blobUrl(`sha256:${hex}`)).toBe(`https://assets.example.test:8443/blobs/sha256/${hex}?ogm_pass=p.q`);
  const proxied = `${location.origin}/api/v1/artifacts/media/d/g/b/cover.png?loadingPreview=1`;
  expect(apiResourceUrl(proxied)).toBe(
    'https://assets.example.test:8443/api/v1/artifacts/media/d/g/b/cover.png?loadingPreview=1&ogm_pass=p.q',
  );
  expect(apiMediaProps(`/blobs/sha256/${hex}`).crossOrigin).toBe('anonymous');
  expect(apiResourceUrl('/api/catalog/assets/rain/waveform')).toBe('/api/catalog/assets/rain/waveform');
});

it('asks for a new pass when the account changes, retrying a failure at most once a minute', async () => {
  vi.resetModules();
  vi.stubEnv('VITE_ASSET_ORIGIN', 'https://assets.example.test');
  const fetcher = vi.fn(async () => new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', fetcher);
  const { noteSessionUser, refreshAssetPass } = await import('./asset-pass');

  let now = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);

  noteSessionUser(null);
  expect(fetcher).toHaveBeenCalledTimes(0);
  noteSessionUser('u1');
  await refreshAssetPass();
  expect(fetcher).toHaveBeenCalledTimes(1);
  // Every API response reports the account; a failed pass must not turn each into another request.
  noteSessionUser('u1');
  noteSessionUser('u1');
  expect(fetcher).toHaveBeenCalledTimes(1);
  now += 61_000;
  noteSessionUser('u1');
  await refreshAssetPass();
  expect(fetcher).toHaveBeenCalledTimes(2);
  noteSessionUser('u2');
  expect(fetcher).toHaveBeenCalledTimes(3);
});

// #3307: the broker reads hashed blobs from this root, so a bad value must fail the build, not every game load.
it('takes the asset CDN root only as an https directory URL', async () => {
  vi.stubEnv('VITE_ASSET_CDN_ROOT', '');
  expect((await import('./origin')).assetCdnRoot).toBeUndefined();
  vi.resetModules();
  vi.stubEnv('VITE_ASSET_CDN_ROOT', 'https://cdn.example.test/');
  expect((await import('./origin')).assetCdnRoot).toBe('https://cdn.example.test/');
  for (const bad of ['http://cdn.example.test/', 'https://cdn.example.test/blobs', 'https://cdn.example.test/#a']) {
    vi.resetModules();
    vi.stubEnv('VITE_ASSET_CDN_ROOT', bad);
    await expect(import('./origin')).rejects.toThrow('VITE_ASSET_CDN_ROOT');
  }
});
