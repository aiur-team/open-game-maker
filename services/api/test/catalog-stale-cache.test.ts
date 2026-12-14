import { afterEach, describe, expect, it, vi } from 'vitest';
import { staleCache } from '../src/catalog/stale-cache.js';

afterEach(() => vi.useRealTimers());

describe('style family cache', () => {
  it('serves the previous entry during a single refresh when inputs change', async () => {
    let version = 'one';
    let finish!: (value: string) => void;
    const build = vi
      .fn()
      .mockResolvedValueOnce('old')
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            finish = resolve;
          }),
      );
    const cache = staleCache(build, async () => version, 43_200_000);
    await cache.warm();
    version = 'two';
    expect(await cache.get()).toEqual({ value: 'old', stale: true });
    expect(await cache.get()).toEqual({ value: 'old', stale: true });
    expect(build).toHaveBeenCalledTimes(2);
    finish('new');
    await vi.waitFor(async () => expect(await cache.get()).toEqual({ value: 'new', stale: false }));
  });

  it('does not rebuild unchanged inputs after five minutes and retries a failed refresh', async () => {
    vi.useFakeTimers();
    let version = 'one';
    const build = vi
      .fn()
      .mockResolvedValueOnce('old')
      .mockRejectedValueOnce(new Error('failed'))
      .mockResolvedValue('new');
    const cache = staleCache(build, async () => version, 43_200_000);
    await cache.warm();
    vi.advanceTimersByTime(600_000);
    expect(await cache.get()).toEqual({ value: 'old', stale: false });
    expect(build).toHaveBeenCalledTimes(1);
    version = 'two';
    expect(await cache.get()).toEqual({ value: 'old', stale: true });
    await vi.waitFor(async () => {
      await cache.get();
      expect(build).toHaveBeenCalledTimes(3);
    });
    await vi.waitFor(async () => expect(await cache.get()).toEqual({ value: 'new', stale: false }));
  });
});
