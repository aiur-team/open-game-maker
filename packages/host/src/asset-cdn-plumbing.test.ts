import { createHash } from 'node:crypto';

import { expect, it, vi } from 'vitest';

import type { FrameStore } from './asset-cas.js';

const bind = vi.hoisted(() =>
  vi.fn(() => ({
    proof: 'p',
    ready: new Promise<boolean>(() => undefined),
    connected: new Promise<boolean>(() => undefined),
    arm: () => undefined,
    dispose: () => undefined,
  })),
);
const serve = vi.hoisted(() => vi.fn(() => () => undefined));
vi.mock('./asset-frame.js', () => ({ bindAssetFrame: bind }));
vi.mock('./asset-broker.js', () => ({ serveAssetPort: serve }));
vi.mock('./owned-data.js', () => ({
  listenForOwnedData: () => ({ challenge: 'c', stop: () => undefined }),
}));
const { navigateFrameAssets } = await import('./owned-data-authenticated.js');

// #3307: a frame option that never reaches the broker leaves every hashed blob on the NUC, silently.
it('hands the CDN root from the frame options to the broker on both frame paths', () => {
  const options = {
    container: document.body,
    gamesOrigin: 'https://games.example.test',
    gameId: 'game',
    buildId: 'build',
    assetCdnRoot: 'https://cdn.example.test/',
  } as Parameters<typeof navigateFrameAssets>[1];
  const source = new URL('https://games.example.test/g/game/build/index.html');
  const launch = { approval: { adapterIntegrity: 'sha384-x' } } as Parameters<typeof navigateFrameAssets>[4];
  for (const owned of [undefined, launch]) {
    const frame = document.createElement('iframe');
    navigateFrameAssets(frame, options, source, 'https://app.example.test', owned, vi.fn(), vi.fn());
  }
  expect(bind).toHaveBeenCalledTimes(2);
  for (const [, , , limits] of bind.mock.calls as unknown as [unknown, unknown, unknown, { cdnRoot?: string }][])
    expect(limits.cdnRoot).toBe('https://cdn.example.test/');
});

const published = {
  container: document.body,
  gamesOrigin: 'https://games.example.test',
  gamesCdnOrigin: 'https://play.example.test',
  gameId: 'game',
  buildId: 'build',
  build: 'published',
} as Parameters<typeof navigateFrameAssets>[1];
const startBroker = () =>
  (bind.mock.calls.at(-1) as unknown as [0, 0, 0, { startBroker: (...args: unknown[]) => void }])[3].startBroker(
    {},
    'game',
    'build',
  );

// #3324: a published game on the games Worker gets every file from there, and nothing through the API.
it('gives both frame paths of a published build the games Worker as their only source', async () => {
  const fetch = vi.fn(async (url: string) =>
    url.endsWith('/play-token')
      ? new Response(JSON.stringify({ token: `${'a'.repeat(20)}.${'b'.repeat(43)}` }))
      : new Response(JSON.stringify({ version: 1, files: {} })),
  );
  vi.stubGlobal('fetch', fetch);
  const source = new URL('https://games.example.test/g/game/build/index.html');
  const launch = { approval: { adapterIntegrity: 'sha384-x' } } as Parameters<typeof navigateFrameAssets>[4];
  for (const owned of [undefined, launch]) {
    bind.mockClear();
    serve.mockClear();
    fetch.mockClear();
    const frame = document.createElement('iframe');
    navigateFrameAssets(frame, published, source, 'https://app.test', owned, vi.fn(), vi.fn());
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve));
    startBroker();
    expect(serve.mock.calls[0]).toEqual([
      {},
      'game',
      'build',
      {
        ...{ files: expect.any(Function), playToken: expect.any(Function) },
        ...{ frameBinding: true, onProgress: expect.any(Function) },
      },
    ]);
  }
  vi.unstubAllGlobals();
});

it('gets a new play token before the old one ends, and asks again with the next file when that fails', async () => {
  const [first, second] = ['a', 'c'].map((letter) => `${letter.repeat(20)}.${'b'.repeat(43)}`);
  const tokens = [first, undefined, second];
  const files = ['hero', 'song', 'boss'].map((text) => [
    text,
    `${createHash('sha256').update(text).digest('hex')}.bin`,
  ]);
  const [hero, song, boss] = files.map(([, key]) => key);
  const listed = Object.fromEntries(files.map(([text, key]) => [text, { key, bytes: 4 }]));
  const asked: string[] = [];
  const bodies: unknown[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    asked.push(url.split('/').at(-1)!);
    if (init?.body) bodies.push(JSON.parse(String(init.body)));
    if (url.endsWith('/play-token')) return new Response(JSON.stringify({ token: tokens.shift() }));
    if (url.includes('files.json')) return new Response(JSON.stringify({ version: 1, files: listed }));
    return new Response(files.find(([, key]) => url.includes(key!))![0]);
  });
  serve.mockClear();
  const source = new URL('https://games.example.test/g/game/build/index.html');
  navigateFrameAssets(
    document.createElement('iframe'),
    published,
    source,
    'https://app.test',
    undefined,
    vi.fn(),
    vi.fn(),
  );
  await vi.waitFor(() => expect(asked).toHaveLength(2));
  await new Promise((resolve) => setTimeout(resolve));
  startBroker();
  const store = (serve.mock.calls[0] as unknown as [0, 0, 0, { files: FrameStore }])[3].files;
  const read = (path: string) => store({ path, limit: 10 }, new Headers(), new AbortController().signal);
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 30_000);
  await read('hero');
  clock.mockReturnValue(now + 9.5 * 60_000);
  await read('song');
  await read('boss');
  expect(asked).toEqual([
    'play-token',
    `files.json?t=${first}`,
    `${hero}?t=${first}`,
    'play-token',
    `${song}?t=${first}`,
    'play-token',
    `${boss}?t=${second}`,
  ]);
  // The old token shows the API that this frame plays the version already.
  const again = { buildId: 'build', held: first };
  expect(bodies).toEqual([{ buildId: 'build' }, again, again]);
  clock.mockRestore();
  vi.unstubAllGlobals();
});
