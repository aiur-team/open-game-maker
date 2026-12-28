import { afterEach, expect, it, vi } from 'vitest';

import { navigateCdnFrame } from './asset-navigate-cdn.js';
import { navigateFrameAssets } from './owned-data-authenticated.js';

const TOKEN = `${'a'.repeat(20)}.${'b'.repeat(43)}`;

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function opaqueFrame() {
  const frame = document.createElement('iframe');
  Object.defineProperty(frame, 'sandbox', { value: { contains: (value: string) => value === 'allow-scripts' } });
  return frame;
}

/** The API's token route and the games Worker's file list, each with its status. */
function servers(token = 200, list = 200) {
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) =>
    url.endsWith('/play-token')
      ? new Response(token === 200 ? JSON.stringify({ token: TOKEN }) : null, { status: token })
      : new Response(list === 200 ? JSON.stringify({ version: 1, files: {} }) : null, { status: list }),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const options = {
  gamesCdnOrigin: 'https://play.makeopen.test',
  gamesOrigin: 'https://games.example.test',
  appOrigin: 'https://app.makeopen.test',
  gameId: 'game',
  buildId: 'build',
};

it('gets a play token, then loads the entry from the CDN with the token in the query and the proof in the fragment', async () => {
  const fetch = servers();
  const frame = opaqueFrame();
  const navigation = navigateCdnFrame(frame, {
    ...options,
    params: new URLSearchParams({ build: 'published', protocol: '3', t: 'not-a-token' }),
    assetApiUrl: (path) => `https://api.makeopen.test${path}`,
  });
  // jsdom fires the blank document's load itself; the token request is still in flight then.
  document.body.append(frame);
  await vi.waitFor(() => expect(frame.getAttribute('src')).toBeTruthy());

  const [url, init] = fetch.mock.calls[0]!;
  expect(url).toBe('https://api.makeopen.test/api/v1/games/game/play-token');
  expect(init).toMatchObject({ method: 'POST', credentials: 'include', body: JSON.stringify({ buildId: 'build' }) });
  expect(fetch.mock.calls[1]![0]).toBe(`https://play.makeopen.test/g/game/build/files.json?t=${TOKEN}`);
  const source = new URL(frame.getAttribute('src')!);
  expect(source.origin + source.pathname).toBe('https://play.makeopen.test/g/game/build/index.html');
  expect(Object.fromEntries(source.searchParams)).toEqual({ build: 'published', protocol: '3', t: TOKEN });
  const fragment = new URLSearchParams(source.hash.slice(1));
  expect(fragment.get('proof')).toMatch(/^[0-9a-f]{32}$/u);
  expect(fragment.get('origin')).toBe('https://app.makeopen.test');
  expect(source.search).not.toContain(fragment.get('proof'));
  navigation.dispose();
});

// Cloudflare holds a copy only: without it a game must still play from the games host (Kevin, 2026-12-21).
it.each([
  ['the Worker does not hold the build', 200, 404],
  ['the Worker is down', 200, 503],
  ['the API signs no tokens', 503, 200],
])('plays from the games host when %s', async (_why, token, list) => {
  servers(token, list);
  const posted: string[] = [];
  vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(function (this: HTMLFormElement) {
    posted.push(`${this.method} ${this.action} ${this.target === frame.name}`);
  });
  const frame = opaqueFrame();
  const navigation = navigateCdnFrame(frame, { ...options, params: new URLSearchParams({ seed: '7' }) });
  // jsdom takes a name at any time, Chromium only before the frame is in the page.
  expect(frame.name).toMatch(/^ogm_/u);
  document.body.append(frame);
  await vi.waitFor(() => expect(posted).toHaveLength(1));
  expect(posted).toEqual([
    'post https://games.example.test/frame-bootstrap/game/build/index.html?seed=7&appRuntime=1 true',
  ]);
  expect(frame.hasAttribute('src')).toBe(false);
  navigation.dispose();
});

it('refuses a non-https CDN origin', () => {
  expect(() => navigateCdnFrame(opaqueFrame(), { ...options, gamesCdnOrigin: 'http://play.makeopen.test' })).toThrow(
    'invalid games CDN origin',
  );
});

it('uses the CDN for every finished build; previews keep the NUC bootstrap', async () => {
  const fetch = servers();
  const source = new URL('https://games.example.test/g/game/build/index.html?build=published');
  const base = {
    container: document.body,
    gamesOrigin: 'https://games.example.test',
    gamesCdnOrigin: 'https://play.makeopen.test',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
  } as const;
  for (const launch of [
    { ...base, build: 'published' },
    { ...base, build: 'published', previewTicket: '7', preview: true },
    { ...base, build: 'test' },
  ]) {
    navigateFrameAssets(
      opaqueFrame(),
      launch as unknown as Parameters<typeof navigateFrameAssets>[1],
      source,
      'https://app.makeopen.test',
      undefined,
      vi.fn(),
      vi.fn(),
    );
  }
  await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
  expect(fetch.mock.calls.filter(([url]) => url.endsWith('/play-token'))).toHaveLength(2);
});
