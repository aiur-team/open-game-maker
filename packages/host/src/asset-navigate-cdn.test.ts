import { afterEach, expect, it, vi } from 'vitest';

import { navigateCdnFrame } from './asset-navigate-cdn.js';
import { navigateFrameAssets } from './owned-data-authenticated.js';

const TOKEN = `${'a'.repeat(20)}.${'b'.repeat(43)}`;

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function opaqueFrame() {
  const frame = document.createElement('iframe');
  Object.defineProperty(frame, 'sandbox', { value: { contains: (value: string) => value === 'allow-scripts' } });
  return frame;
}

function api(status = 200) {
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
    status === 200 ? new Response(JSON.stringify({ token: TOKEN })) : new Response(null, { status }),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

it('gets a play token, then loads the entry from the CDN with the token in the query and the proof in the fragment', async () => {
  const fetch = api();
  const frame = opaqueFrame();
  const navigation = navigateCdnFrame(frame, {
    gamesCdnOrigin: 'https://play.makeopen.test',
    appOrigin: 'https://app.makeopen.test',
    gameId: 'game',
    buildId: 'build',
    params: new URLSearchParams({ build: 'published', protocol: '3' }),
    assetApiUrl: (path) => `https://api.makeopen.test${path}`,
  });
  // jsdom fires the blank document's load itself; the token request is still in flight then.
  document.body.append(frame);
  await vi.waitFor(() => expect(frame.getAttribute('src')).toBeTruthy());

  const [url, init] = fetch.mock.calls[0]!;
  expect(url).toBe('https://api.makeopen.test/api/v1/games/game/play-token');
  expect(init).toMatchObject({ method: 'POST', credentials: 'include', body: JSON.stringify({ buildId: 'build' }) });
  const source = new URL(frame.getAttribute('src')!);
  expect(source.origin + source.pathname).toBe('https://play.makeopen.test/g/game/build/index.html');
  expect(Object.fromEntries(source.searchParams)).toEqual({ build: 'published', protocol: '3', t: TOKEN });
  const fragment = new URLSearchParams(source.hash.slice(1));
  expect(fragment.get('proof')).toMatch(/^[0-9a-f]{32}$/u);
  expect(fragment.get('origin')).toBe('https://app.makeopen.test');
  expect(source.search).not.toContain(fragment.get('proof'));
  navigation.dispose();
});

it('does not navigate when the API refuses a token, and refuses a non-https CDN origin', async () => {
  api(403);
  const frame = opaqueFrame();
  const navigation = navigateCdnFrame(frame, {
    gamesCdnOrigin: 'https://play.makeopen.test',
    appOrigin: 'https://app.makeopen.test',
    gameId: 'game',
    buildId: 'build',
  });
  document.body.append(frame);
  frame.dispatchEvent(new Event('load'));
  expect(await navigation.connected).toBe(false);
  expect(frame.hasAttribute('src')).toBe(false);
  expect(() =>
    navigateCdnFrame(opaqueFrame(), {
      gamesCdnOrigin: 'http://play.makeopen.test',
      appOrigin: 'https://app.makeopen.test',
      gameId: 'g',
      buildId: 'b',
    }),
  ).toThrow('invalid games CDN origin');
});

it('uses the CDN only for a published build; previews keep the NUC bootstrap', async () => {
  const fetch = api();
  const source = new URL('https://games.example.test/g/game/build/index.html?build=published');
  const base = {
    container: document.body,
    gamesOrigin: 'https://games.example.test',
    gamesCdnOrigin: 'https://play.makeopen.test',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
  } as const;
  for (const options of [
    { ...base, build: 'published' },
    { ...base, build: 'published', previewTicket: '7', preview: true },
    { ...base, build: 'test' },
  ]) {
    navigateFrameAssets(
      opaqueFrame(),
      options as unknown as Parameters<typeof navigateFrameAssets>[1],
      source,
      'https://app.makeopen.test',
      undefined,
      vi.fn(),
      vi.fn(),
    );
  }
  await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
  expect(fetch.mock.calls.filter(([url]) => url.endsWith('/play-token'))).toHaveLength(1);
});
