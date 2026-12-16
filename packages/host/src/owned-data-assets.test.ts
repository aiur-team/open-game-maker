import { afterEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createFetch: vi.fn(),
  disposeScripts: vi.fn(),
}));
vi.mock('./asset-client.js', () => ({
  createAssetClient: () => ({ close: mocks.close }),
  requireExactIntegrity: vi.fn(),
}));
vi.mock('./asset-fetch.js', () => ({ createAssetFetch: mocks.createFetch }));
vi.mock('./asset-script.js', () => ({ installAssetScripts: () => ({ dispose: mocks.disposeScripts }) }));

import { installOwnedDataAssets } from './owned-data-assets.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('preserves an authenticated asset channel in the back-forward cache and closes it on real navigation', () => {
  const originalFetch = globalThis.fetch;
  const authenticatedFetch = vi.fn();
  mocks.createFetch.mockReturnValue(authenticatedFetch);
  vi.stubGlobal('Worker', class {});
  const assets = installOwnedDataAssets({} as MessagePort, {
    assetBase: 'https://games.example.test/g/game/build/',
    gameId: 'game',
    buildId: 'build',
  });
  expect(globalThis.fetch).toBe(authenticatedFetch);
  window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
  expect(mocks.close).not.toHaveBeenCalled();
  window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
  expect(mocks.close).toHaveBeenCalledOnce();
  expect(mocks.disposeScripts).toHaveBeenCalledOnce();
  expect(globalThis.fetch).toBe(originalFetch);
  assets.dispose();
  expect(mocks.close).toHaveBeenCalledOnce();
});
