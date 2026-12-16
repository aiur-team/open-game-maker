import { afterEach, expect, it, vi } from 'vitest';

const { context } = vi.hoisted(() => ({
  context: {
    init: vi.fn(),
    loadEffect: (_data: unknown, _scale: number, ready: () => void) => (queueMicrotask(ready), { nativeptr: 1 }),
    play: () => {
      const handle = { exists: true, stop: () => (handle.exists = false), setLocation: vi.fn() };
      return handle;
    },
    stopAll: vi.fn(),
    update: vi.fn(),
    draw: vi.fn(),
    releaseEffect: vi.fn(),
  },
}));
vi.mock('./runtime.js', () => ({ loadEffekseer: async () => ({ createContext: () => context, releaseContext() {} }) }));
vi.mock('./finish.js', () => ({
  parsePalette: () => [],
  createFinishPass: () => ({ begin() {}, end() {}, dispose() {} }),
}));

import { createVfx } from './vfx.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it('keeps a bounded set of effects visible when the shared controller uses minimal quality', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ getExtension: () => null } as never);
  vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) }));
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  const vfx = await createVfx({ canvas, wasmUrl: '/runtime.wasm', maxEffects: 8, budget: false });
  await vfx.load('spark', '/spark.efk');
  const handles = Array.from({ length: 8 }, () => vfx.play('spark', 0, 0)!);
  expect(handles.every((handle) => handle.alive)).toBe(true);

  vfx.setQuality('minimal');
  expect(handles.filter((handle) => handle.alive)).toHaveLength(2);
  expect(vfx.play('spark', 0, 0)).toBeNull();
  vfx.frame(16);
  expect(context.draw).toHaveBeenCalled();
  vfx.destroy();
});

it('keeps capacity monotonic for a single effect across the reduced tiers', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ getExtension: () => null } as never);
  vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) }));
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  const vfx = await createVfx({ canvas, wasmUrl: '/runtime.wasm', maxEffects: 1, quality: 'low', budget: false });
  await vfx.load('spark', '/spark.efk');
  const handle = vfx.play('spark', 0, 0);
  expect(handle?.alive).toBe(true);
  vfx.setQuality('minimal');
  expect(handle?.alive).toBe(true);
  expect(vfx.play('spark', 0, 0)).toBeNull();
  vfx.destroy();
});
