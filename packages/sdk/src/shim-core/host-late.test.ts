import type { SaveData } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { createShimHostV1 } from './host.js';

it('allows a family to release a timed-out hold and observe a late save', async () => {
  vi.useFakeTimers();
  try {
    let resolve!: (value: SaveData<string>) => void;
    const pending = new Promise<SaveData<string>>((done) => {
      resolve = done;
    });
    const report = { ms: 120, fetchedBytes: 16, cachedBytes: 8, fetchedFiles: 1, cachedFiles: 1, persisted: null };
    const runtime = {
      send: vi.fn(),
      hooks: { ready: false },
      onStep: vi.fn(() => () => undefined),
      host: {
        capabilities: new Set<string>(),
        viewport: { current: vi.fn(), onChange: vi.fn(() => () => undefined) },
        settings: { onChange: vi.fn(() => () => undefined) },
      },
    };
    const shim = createShimHostV1(runtime, {
      loadReport: () => report,
      startupRestore: { pending, timeoutMs: 20 },
    });
    if (shim.startupRestore?.kind !== 'pending') throw new Error('expected pending startup restore');
    const wait = expect(shim.startupRestore.wait()).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(20);
    await wait;
    expect(() => shim.ready()).toThrow('startup restore must complete');
    shim.startupRestore.releaseHold?.();
    shim.ready();
    expect(runtime.send).toHaveBeenCalledWith('load.done', report);
    const save = { saveSchemaVersion: 1, data: 'sram' };
    resolve(save);
    await expect(shim.startupRestore.late?.()).resolves.toEqual(save);
    shim.dispose();
  } finally {
    vi.useRealTimers();
  }
});
