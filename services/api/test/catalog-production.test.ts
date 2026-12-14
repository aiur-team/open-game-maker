import { afterEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ load: vi.fn<() => Promise<unknown>>() }));
vi.mock('@ogm/config', () => ({ loadEnv: () => ({ OGM_ASSETS_ROOT: '/assets' }) }));
vi.mock('../src/catalog/cache.js', () => ({ catalogCache: () => state.load }));

afterEach(() => vi.useRealTimers());

it('warms at startup and returns promptly until the projection is ready', async () => {
  vi.useFakeTimers();
  let finish!: (value: unknown) => void;
  const loading = new Promise((resolve) => {
    finish = resolve;
  });
  state.load.mockReturnValue(loading);
  const { productionCatalog } = await import('../src/catalog/production.js');
  expect(state.load).toHaveBeenCalledOnce();
  const cold = productionCatalog();
  await vi.advanceTimersByTimeAsync(5_000);
  await expect(cold).resolves.toBeUndefined();
  const index = { assets: [] };
  finish(index);
  await expect(productionCatalog()).resolves.toBe(index);
  expect(vi.getTimerCount()).toBe(0);
});
