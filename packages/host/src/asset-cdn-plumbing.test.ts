import { expect, it, vi } from 'vitest';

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

// #3324: a published game on the games Worker gets every file from there, and nothing through the API.
it('gives both frame paths of a published build the games Worker as their only source', async () => {
  const fetch = vi.fn(async (url: string) =>
    url.endsWith('/play-token')
      ? new Response(JSON.stringify({ token: `${'a'.repeat(20)}.${'b'.repeat(43)}` }))
      : new Response(JSON.stringify({ version: 1, files: {} })),
  );
  vi.stubGlobal('fetch', fetch);
  const options = {
    container: document.body,
    gamesOrigin: 'https://games.example.test',
    gamesCdnOrigin: 'https://play.example.test',
    gameId: 'game',
    buildId: 'build',
    build: 'published',
  } as Parameters<typeof navigateFrameAssets>[1];
  const source = new URL('https://games.example.test/g/game/build/index.html');
  const launch = { approval: { adapterIntegrity: 'sha384-x' } } as Parameters<typeof navigateFrameAssets>[4];
  for (const owned of [undefined, launch]) {
    bind.mockClear();
    serve.mockClear();
    fetch.mockClear();
    navigateFrameAssets(document.createElement('iframe'), options, source, 'https://app.test', owned, vi.fn(), vi.fn());
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve));
    const [, , , { startBroker }] = bind.mock.calls[0] as unknown as [
      unknown,
      unknown,
      unknown,
      { startBroker: (...args: unknown[]) => void },
    ];
    startBroker({}, 'game', 'build');
    expect(serve.mock.calls[0]).toEqual([
      {},
      'game',
      'build',
      { files: expect.any(Function), onProgress: expect.any(Function) },
    ]);
  }
  vi.unstubAllGlobals();
});
