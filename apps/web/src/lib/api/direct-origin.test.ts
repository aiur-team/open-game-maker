import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('uses the configured API origin for API calls, streams, sign-out and blobs', async () => {
  vi.resetModules();
  vi.stubEnv('VITE_API_ORIGIN', 'https://api.example.test/');
  const [{ api, sse }, { getAuthCapabilities, signOut }, { blobUrl }] = await Promise.all([
    import('./client'),
    import('./auth'),
    import('../blob-url'),
  ]);
  const fetcher = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () =>
    Response.json({ providers: [] }),
  );
  const eventSource = vi.fn(function () {});
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('EventSource', eventSource);

  await api('/games');
  sse('/jobs/123/chat');
  await getAuthCapabilities();
  await signOut('expected-session');

  const requests = fetcher.mock.calls.map(([input, init]) => [
    input instanceof Request ? input.url : String(input),
    init?.credentials,
  ]);
  expect(requests).toEqual([
    ['https://api.example.test/api/v1/games', 'include'],
    ['https://api.example.test/auth/providers', 'include'],
    ['https://api.example.test/api/v1/me/sign-ins', 'include'],
    ['https://api.example.test/auth/sign-out', 'include'],
  ]);
  expect(eventSource).toHaveBeenCalledWith('https://api.example.test/api/v1/jobs/123/chat', { withCredentials: true });
  expect(blobUrl(`sha256:${'a'.repeat(64)}`)).toBe(`https://api.example.test/blobs/sha256/${'a'.repeat(64)}`);
});

it('reads catalogue media and converts cached proxy art without moving game-host or static assets', async () => {
  vi.resetModules();
  vi.stubEnv('VITE_API_ORIGIN', 'https://api.example.test');
  const [{ apiMediaProps, apiResourceUrl }, { catalogueMediaUrl, catalogueWaveform }] = await Promise.all([
    import('./origin'),
    import('../../routes/catalogue/api'),
  ]);
  const fetcher = vi.fn(async () => Response.json({ peaks: [] }));
  vi.stubGlobal('fetch', fetcher);

  const waveform = catalogueMediaUrl('/api/catalog/assets/rain/waveform?v=2')!;
  await catalogueWaveform(waveform);
  expect(fetcher).toHaveBeenCalledWith(
    'https://api.example.test/api/catalog/assets/rain/waveform?v=2',
    expect.objectContaining({ credentials: 'include' }),
  );
  expect(catalogueMediaUrl('/api/catalog/%2e%2e/v1/games')).toBeUndefined();
  expect(catalogueMediaUrl('https://other.example.test/api/catalog/art')).toBeUndefined();

  const cover = '/api/v1/artifacts/media/d/game/build/media/thumbnail.png';
  expect(apiMediaProps(`${window.location.origin}${cover}`)).toEqual({
    src: `https://api.example.test${cover}`,
    crossOrigin: 'use-credentials',
  });
  expect(apiResourceUrl('/art/logo.png')).toBe('/art/logo.png');
  expect(apiResourceUrl('https://games.example.test/g/game/index.html')).toBe(
    'https://games.example.test/g/game/index.html',
  );
});

it('keeps local and tailnet proxy paths relative when the API origin is unset', async () => {
  vi.resetModules();
  vi.stubEnv('VITE_API_ORIGIN', '');
  const { apiMediaProps, apiOrigin, apiUrl } = await import('./origin');
  expect(apiOrigin).toBe('');
  expect(apiUrl('/auth/providers')).toBe('/auth/providers');
  expect(apiMediaProps('/blobs/sha256/hash')).toEqual({ src: '/blobs/sha256/hash', crossOrigin: undefined });
});

it('renders New Game logo choices on the API origin with the session cookie', async () => {
  vi.resetModules();
  vi.stubEnv('VITE_API_ORIGIN', 'https://api.example.test');
  const { GlassLogoOption } = await import('../../components/glass/GlassLogo');
  const path = '/api/v1/new-game/logos/fixture/0.png';
  const { container } = render(
    createElement(GlassLogoOption, { logo: path, label: 'Logo option', selected: false, onSelect: vi.fn() }),
  );
  const image = container.querySelector('img');
  expect(image).toHaveAttribute('src', `https://api.example.test${path}`);
  expect(image).toHaveAttribute('crossorigin', 'use-credentials');
});

it('sends background telemetry to the API origin without an unload-time preflight', async () => {
  vi.resetModules();
  vi.stubEnv('VITE_API_ORIGIN', 'https://api.example.test');
  const { track, flush } = await import('../../features/telemetry/telemetry');
  const sendBeacon = vi.fn<(url: string, data: Blob) => boolean>(() => true);
  vi.stubGlobal('navigator', { userAgent: 'Browser test', sendBeacon });
  track({ kind: 'session_end', reason: 'pagehide' });
  flush(true);
  expect(sendBeacon).toHaveBeenCalledOnce();
  const [url, bytes] = sendBeacon.mock.calls[0]!;
  expect(url).toBe('https://api.example.test/api/v1/telemetry/client-events');
  expect(bytes.type).toBe('text/plain');
});

it('rejects an API setting with a path or embedded credentials', async () => {
  for (const origin of ['https://api.example.test/api', 'https://user@api.example.test']) {
    vi.resetModules();
    vi.stubEnv('VITE_API_ORIGIN', origin);
    await expect(import('./origin')).rejects.toThrow('VITE_API_ORIGIN must be an HTTP(S) origin');
  }
});
