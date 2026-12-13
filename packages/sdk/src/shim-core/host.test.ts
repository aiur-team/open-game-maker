// @vitest-environment jsdom
import type { HostApi, SaveData } from '@ogm/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createShimHostV1 } from './host.js';

const report = { ms: 120, fetchedBytes: 16, cachedBytes: 8, fetchedFiles: 1, cachedFiles: 1, persisted: null };
const save: SaveData<string> = { saveSchemaVersion: 1, data: 'sram' };

function fixture() {
  const stopInput = vi.fn();
  const stopResize = vi.fn();
  const stopSettings = vi.fn();
  const view = {
    w: 240,
    h: 160,
    dpr: 1,
    orientation: 'landscape' as const,
    safe: { top: 0, right: 0, bottom: 0, left: 0 },
  };
  const runtime = {
    send: vi.fn(),
    hooks: { ready: true },
    onStep: vi.fn<Parameters<typeof createShimHostV1>[0]['onStep']>(() => stopInput),
    host: {
      capabilities: new Set(['host.pause']),
      viewport: { current: () => view, onChange: vi.fn(() => stopResize) },
      settings: { onChange: vi.fn<HostApi['settings']['onChange']>(() => stopSettings) },
    },
  };
  return { runtime, stopInput, stopResize, stopSettings };
}

function pendingRestore() {
  let resolve!: (value: SaveData<string>) => void;
  const promise = new Promise<SaveData<string>>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Shim V1 host', () => {
  it('treats bridge readiness, startup restore and the first rendered frame as separate milestones', async () => {
    const { runtime } = fixture();
    const milestones = ['bridge ready with startup hold'];
    const noteFrame = () => milestones.push('host observed first frame');
    window.addEventListener('gm-frame-ready', noteFrame, { once: true });
    const startup = pendingRestore();
    const shim = createShimHostV1(runtime, {
      loadReport: () => report,
      startupRestore: { pending: startup.promise, timeoutMs: 1000 },
    });
    expect(runtime.hooks.ready).toBe(false);
    expect(shim.capabilities.has('host.pause')).toBe(true);
    expect(shim.viewport.current().w).toBe(240);
    shim.loadProgress({ phase: 'boot', loaded: 1, total: 2, cachedBytes: 8 });
    expect(() => shim.ready()).toThrow('startup restore must complete');
    expect(runtime.send.mock.calls.map(([type]) => type)).toEqual(['load.progress']);
    expect(shim.startupRestore?.kind).toBe('pending');
    if (shim.startupRestore?.kind !== 'pending') throw new Error('expected pending startup restore');
    const engine = shim.startupRestore.wait().then((snapshot) => {
      expect(snapshot).toEqual(save);
      milestones.push('engine read restored save');
    });
    startup.resolve(save);
    await engine;
    expect(runtime.hooks.ready).toBe(false);
    milestones.push('engine rendered');
    shim.ready();
    shim.ready();
    expect(runtime.hooks.ready).toBe(true);
    expect(milestones).toEqual([
      'bridge ready with startup hold',
      'engine read restored save',
      'engine rendered',
      'host observed first frame',
    ]);
    expect(runtime.send.mock.calls).toEqual([
      ['load.progress', { phase: 'boot', loaded: 1, total: 2, cachedBytes: 8 }],
      ['load.progress', { phase: 'ready', loaded: 1, total: 1, cachedBytes: 8 }],
      ['load.done', report],
    ]);
  });

  it('offers an already loaded snapshot and bounds a pending restore', async () => {
    vi.useFakeTimers();
    const { runtime } = fixture();
    const shim = createShimHostV1(runtime, { loadReport: () => report, startupRestore: { save } });
    expect(shim.startupRestore).toEqual({ kind: 'available', save });
    const startup = pendingRestore();
    const pending = createShimHostV1(runtime, {
      loadReport: () => report,
      startupRestore: { pending: startup.promise, timeoutMs: 20 },
    });
    if (pending.startupRestore?.kind !== 'pending') throw new Error('expected pending startup restore');
    const wait = expect(pending.startupRestore.wait()).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(20);
    await wait;
    startup.resolve(save);
    await expect(pending.startupRestore.wait()).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(() => pending.ready()).toThrow('startup restore must complete');
    expect(runtime.send).not.toHaveBeenCalled();

    const empty = createShimHostV1(runtime, {
      loadReport: () => report,
      startupRestore: { pending: Promise.resolve(undefined), timeoutMs: 20 },
    });
    if (empty.startupRestore?.kind !== 'pending') throw new Error('expected pending startup restore');
    await expect(empty.startupRestore.wait()).resolves.toBeUndefined();
    empty.ready();
    expect(runtime.send).toHaveBeenCalledWith('load.done', report);
  });

  it('releases a settings subscription if its initial callback disposes the shim', () => {
    const { runtime, stopSettings } = fixture();
    const shim = createShimHostV1(runtime, { loadReport: () => report });
    runtime.host.settings.onChange.mockImplementation((notify) => {
      notify({ mute: false, volume: 1, textScale: 1, reduceMotion: false });
      return stopSettings;
    });

    const stop = shim.settings.onChange(() => shim.dispose());
    stop();
    expect(stopSettings).toHaveBeenCalledTimes(1);
  });

  it('scopes subscriptions and startup timers to the frame lifetime', async () => {
    vi.useFakeTimers();
    const { runtime, stopInput, stopResize, stopSettings } = fixture();
    const startup = pendingRestore();
    const shim = createShimHostV1(runtime, {
      loadReport: () => report,
      startupRestore: { pending: startup.promise, timeoutMs: 1000 },
    });
    if (shim.startupRestore?.kind !== 'pending') throw new Error('expected pending startup restore');
    const wait = shim.startupRestore.wait();
    const input = vi.fn();
    const stop = shim.onInput(input);
    shim.viewport.onChange(vi.fn());
    shim.settings.onChange(vi.fn());
    const frame = { tick: 1, playerIndex: 0, source: 'gamepad' as const, actions: { move: true } };
    runtime.onStep.mock.lastCall?.[0](1 / 60, [frame]);
    expect(input).toHaveBeenCalledExactlyOnceWith(frame);
    stop();
    shim.dispose();
    shim.dispose();
    shim.ready();
    shim.loadProgress({ phase: 'boot', loaded: 0, total: 1, cachedBytes: 0 });
    expect(runtime.send).not.toHaveBeenCalled();
    expect(stopInput).toHaveBeenCalledTimes(1);
    expect(stopResize).toHaveBeenCalledTimes(1);
    expect(stopSettings).toHaveBeenCalledTimes(1);
    await expect(wait).rejects.toMatchObject({ name: 'AbortError' });
    expect(vi.getTimerCount()).toBe(0);
  });
});
