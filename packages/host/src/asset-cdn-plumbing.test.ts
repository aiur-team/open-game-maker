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
vi.mock('./asset-frame.js', () => ({ bindAssetFrame: bind }));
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
