import type { SaveData } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { features, fixture, reachMain, runtimeConfig, saved } from './adapter-test-fixture.js';
import { createLuantiAdapter, luantiV1Adapter } from './index.js';
import { decodeLuantiSave, encodeLuantiSave } from './save.js';

it('waits for restore and the native first frame, forwarding a pause received during startup', async () => {
  let completeRestore!: (save: SaveData<Uint8Array>) => void;
  const pending = new Promise<SaveData<Uint8Array>>((resolve) => {
    completeRestore = resolve;
  });
  const f = fixture({ kind: 'pending', wait: () => pending });
  const running = luantiV1Adapter.boot(f.config, f.host);
  running.setPaused(true);
  expect(f.port.open).not.toHaveBeenCalled();
  completeRestore(await encodeLuantiSave(saved));
  await vi.waitFor(() => expect(f.calls).toContain('emloop_upload_world_install'));
  expect(f.port.setPaused).toHaveBeenCalledWith(true);
  expect(f.calls).not.toContain('emloop_invoke_main');
  running.setPaused(false);
  await reachMain(f);
  expect(f.calls).toEqual([
    'emloop_init_fs',
    'emloop_install_pack',
    'emloop_upload_world_check',
    'emloop_upload_world_install',
    'emloop_invoke_main',
  ]);
  expect(f.port.setPaused).toHaveBeenCalledWith(true);
  expect(f.host.ready).not.toHaveBeenCalled();
  f.firstFrame();
  await running.startup;
  expect(f.host.ready).toHaveBeenCalledOnce();
  running.dispose();
  running.dispose();
  expect(f.port.dispose).toHaveBeenCalledOnce();
});

it('rejects unsupported browser features before opening the runtime', async () => {
  const f = fixture();
  const running = luantiV1Adapter.boot({ ...f.config, features: { ...features, jspi: false } }, f.host);
  await expect(running.startup).rejects.toThrow('jspi');
  expect(f.port.open).not.toHaveBeenCalled();
  expect(f.port.dispose).toHaveBeenCalledOnce();
  expect(f.host.ready).not.toHaveBeenCalled();
});

it('rejects an incompatible save version before opening the runtime', async () => {
  const f = fixture({ kind: 'available', save: { ...(await encodeLuantiSave(saved)), saveSchemaVersion: 2 } });
  const running = luantiV1Adapter.boot(f.config, f.host);
  await expect(running.startup).rejects.toThrow('save');
  expect(f.port.open).not.toHaveBeenCalled();
});

it('captures the compatible world only inside the quiescent-world callback', async () => {
  const f = fixture();
  const running = luantiV1Adapter.boot(f.config, f.host);
  await reachMain(f);
  f.firstFrame();
  await running.startup;
  await expect(decodeLuantiSave(await running.captureSave(), runtimeConfig)).resolves.toEqual(saved);
  expect(f.quiescence).toHaveBeenCalledOnce();
  running.dispose();
});

it('cancels a pending restore without later opening the frame', async () => {
  let completeRestore!: (save: SaveData<Uint8Array>) => void;
  const pending = new Promise<SaveData<Uint8Array>>((resolve) => {
    completeRestore = resolve;
  });
  const f = fixture({ kind: 'pending', wait: () => pending });
  const running = luantiV1Adapter.boot(f.config, f.host);
  running.dispose();
  await expect(running.startup).rejects.toMatchObject({ name: 'AbortError' });
  completeRestore(await encodeLuantiSave(saved));
  await Promise.resolve();
  expect(f.port.open).not.toHaveBeenCalled();
  expect(f.host.ready).not.toHaveBeenCalled();
});

it('disposes a timed-out loader and never reports the first frame', async () => {
  vi.useFakeTimers();
  try {
    const f = fixture();
    f.config.runtime.timeoutMs = 10;
    f.port.open.mockImplementation(() => new Promise(() => {}));
    const running = luantiV1Adapter.boot(f.config, f.host);
    const rejected = expect(running.startup).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(10);
    await rejected;
    expect(f.port.dispose).toHaveBeenCalledOnce();
    expect(f.host.ready).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('keeps the initial runtime configuration when inputs change during restore', async () => {
  let completeRestore!: (save: SaveData<Uint8Array>) => void;
  const pending = new Promise<SaveData<Uint8Array>>((resolve) => {
    completeRestore = resolve;
  });
  const f = fixture({ kind: 'pending', wait: () => pending });
  const running = luantiV1Adapter.boot(f.config, f.host);
  f.config.runtime.gameRevision = 'changed';
  f.config.features.jspi = false;
  completeRestore(await encodeLuantiSave(saved));
  await reachMain(f);
  f.firstFrame();
  await expect(running.startup).resolves.toBeUndefined();
  running.dispose();
});

it('rejects overlapping captures without destroying the first snapshot or frame', async () => {
  const f = fixture();
  const running = luantiV1Adapter.boot(f.config, f.host);
  await reachMain(f);
  f.firstFrame();
  await running.startup;
  f.delayZip();
  const first = running.captureSave();
  await vi.waitFor(() => expect(f.hasPendingZip()).toBe(true));
  await expect(running.captureSave()).rejects.toThrow('snapshot');
  expect(f.port.dispose).not.toHaveBeenCalled();
  f.finishZip();
  await expect(decodeLuantiSave(await first, runtimeConfig)).resolves.toEqual(saved);
  running.dispose();
});

it('does not continue native launch after the frame is disposed', async () => {
  const f = fixture();
  f.delayFs();
  const running = luantiV1Adapter.boot(f.config, f.host);
  await vi.waitFor(() => expect(f.calls).toContain('emloop_init_fs'));
  running.dispose();
  await expect(running.startup).rejects.toMatchObject({ name: 'AbortError' });
  f.finishFs();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(f.calls).not.toContain('emloop_install_pack');
  expect(f.calls).not.toContain('emloop_invoke_main');
});

it('reports a native exit after startup and tears down the frame', async () => {
  const f = fixture();
  const running = luantiV1Adapter.boot(f.config, f.host);
  await reachMain(f);
  f.firstFrame();
  await running.startup;
  f.exit(1);
  expect(f.host.reportError).toHaveBeenCalledWith('runtime');
  expect(f.port.dispose).toHaveBeenCalledOnce();
});

it('disposes the caller-owned frame when initial configuration is invalid', () => {
  const f = fixture();
  f.config.runtime.worldName = '../unsafe';
  expect(() => luantiV1Adapter.boot(f.config, f.host)).toThrow();
  expect(f.port.dispose).toHaveBeenCalledOnce();
});

it('does not consume the native first-frame deadline while host-paused', async () => {
  vi.useFakeTimers();
  try {
    const f = fixture();
    f.config.runtime.timeoutMs = 10;
    const running = luantiV1Adapter.boot(f.config, f.host);
    void running.startup.catch(() => undefined);
    running.setPaused(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.calls).not.toContain('emloop_invoke_main');
    await vi.advanceTimersByTimeAsync(30);
    expect(f.port.dispose).not.toHaveBeenCalled();
    running.setPaused(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.calls).toContain('emloop_invoke_main');
    expect(f.mainWhilePaused()).toBe(false);
    f.firstFrame();
    await running.startup;
    running.dispose();
  } finally {
    vi.useRealTimers();
  }
});

it('still reports and disposes if native exit cleanup throws', async () => {
  const f = fixture();
  const running = luantiV1Adapter.boot(f.config, f.host);
  await reachMain(f);
  f.firstFrame();
  await running.startup;
  f.free.mockImplementation(() => {
    throw new Error('native free failed');
  });
  expect(() => f.exit(1)).toThrow('native free failed');
  expect(f.host.reportError).toHaveBeenCalledWith('runtime');
  expect(f.port.dispose).toHaveBeenCalledOnce();
});

it('defers first-frame readiness while the host is paused', async () => {
  const f = fixture();
  const running = luantiV1Adapter.boot(f.config, f.host);
  await reachMain(f);
  running.setPaused(true);
  f.firstFrame();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(f.host.ready).not.toHaveBeenCalled();
  running.setPaused(false);
  await running.startup;
  expect(f.host.ready).toHaveBeenCalledOnce();
  running.dispose();
});

it('observes a rejected loader when native exit aborts synchronously', async () => {
  const f = fixture();
  f.port.open.mockImplementation((callbacks) => {
    callbacks.emloop_exited(1);
    return Promise.reject(new Error('loader rejected'));
  });
  const running = luantiV1Adapter.boot(f.config, f.host);
  await expect(running.startup).rejects.toThrow();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(f.port.dispose).toHaveBeenCalledOnce();
});

it('does not initialize native exports if the port disposes during pause setup', async () => {
  const f = fixture();
  f.port.setPaused.mockImplementation(() => running.dispose());
  const running = luantiV1Adapter.boot(f.config, f.host);
  await expect(running.startup).rejects.toMatchObject({ name: 'AbortError' });
  expect(f.cwraps).toEqual([]);
});

it('rejects startup if ready synchronously disposes the frame', async () => {
  const f = fixture();
  vi.mocked(f.host.ready).mockImplementation(() => running.dispose());
  const running = luantiV1Adapter.boot(f.config, f.host);
  await reachMain(f);
  f.firstFrame();
  await expect(running.startup).rejects.toMatchObject({ name: 'AbortError' });
});

it('does not call native discard if disposal races with a mismatched world check', async () => {
  const packed = await encodeLuantiSave(saved);
  const f = fixture({ kind: 'available', save: packed });
  f.mismatchThen(() => running.dispose());
  const running = luantiV1Adapter.boot(f.config, f.host);
  await expect(running.startup).rejects.toMatchObject({ name: 'AbortError' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(f.calls).not.toContain('emloop_upload_world_discard');
});

it('never reports ready while a pause races the native first-frame callback', async () => {
  const f = fixture();
  let readyWhilePaused = false;
  vi.mocked(f.host.ready).mockImplementation(() => {
    readyWhilePaused = f.isPortPaused();
  });
  const running = luantiV1Adapter.boot(f.config, f.host);
  await reachMain(f);
  f.firstFrame();
  let turn = 0;
  const step = () => {
    if (++turn === 3) running.setPaused(true);
    else queueMicrotask(step);
  };
  queueMicrotask(step);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(readyWhilePaused).toBe(false);
  running.setPaused(false);
  await running.startup;
  running.dispose();
});

it('keeps the world alive if native quiescence cannot be acquired before capture', async () => {
  const f = fixture();
  let unavailable = true;
  f.config.withQuiescentWorld = async <T>(capture: () => Promise<T>): Promise<T> => {
    if (unavailable) throw new Error('native pause unavailable');
    return capture();
  };
  const running = luantiV1Adapter.boot(f.config, f.host);
  await reachMain(f);
  f.firstFrame();
  await running.startup;
  await expect(running.captureSave()).rejects.toThrow('native pause unavailable');
  expect(f.port.dispose).not.toHaveBeenCalled();
  unavailable = false;
  await expect(decodeLuantiSave(await running.captureSave(), runtimeConfig)).resolves.toEqual(saved);
  running.dispose();
});

it('keeps the world alive after a completed oversized export', async () => {
  const f = fixture();
  f.config.runtime.maxWorldBytes = 1;
  const running = luantiV1Adapter.boot(f.config, f.host);
  await reachMain(f);
  f.firstFrame();
  await running.startup;
  await expect(running.captureSave()).rejects.toThrow('exceeds the save limit');
  expect(f.port.dispose).not.toHaveBeenCalled();
  await expect(running.captureSave()).rejects.toThrow('exceeds the save limit');
  expect(f.port.dispose).not.toHaveBeenCalled();
  running.dispose();
});

it('releases native quiescence promptly when an active capture is disposed', async () => {
  const f = fixture();
  const released = vi.fn();
  f.config.withQuiescentWorld = async <T>(capture: () => Promise<T>): Promise<T> => {
    try {
      return await capture();
    } finally {
      released();
    }
  };
  const running = luantiV1Adapter.boot(f.config, f.host);
  await reachMain(f);
  f.firstFrame();
  await running.startup;
  f.delayZip();
  const capture = running.captureSave();
  const rejected = expect(capture).rejects.toMatchObject({ name: 'AbortError' });
  await vi.waitFor(() => expect(f.hasPendingZip()).toBe(true));
  running.dispose();
  await rejected;
  await vi.waitFor(() => expect(released).toHaveBeenCalledOnce(), { timeout: 250 });
});

it('disposes an abandoned native export before releasing quiescence', async () => {
  const f = fixture();
  f.config.runtime.timeoutMs = 200;
  let disposedBeforeRelease = false;
  f.config.withQuiescentWorld = async <T>(capture: () => Promise<T>): Promise<T> => {
    try {
      return await capture();
    } finally {
      disposedBeforeRelease = f.port.dispose.mock.calls.length > 0;
    }
  };
  const running = luantiV1Adapter.boot(f.config, f.host);
  await reachMain(f);
  f.firstFrame();
  await running.startup;
  f.delayZip();
  await expect(running.captureSave()).rejects.toThrow('timed out');
  expect(disposedBeforeRelease).toBe(true);
  expect(f.port.dispose).toHaveBeenCalledOnce();
});

it('keeps startup paused when the native resume synchronously requests a new pause', async () => {
  const f = fixture();
  const running = luantiV1Adapter.boot(f.config, f.host);
  running.setPaused(true);
  await vi.waitFor(() => expect(f.port.setPaused).toHaveBeenCalledWith(true));
  const setPaused = f.port.setPaused.getMockImplementation()!;
  let reentered = false;
  f.port.setPaused.mockImplementation((value) => {
    if (!value && !reentered) {
      reentered = true;
      running.setPaused(true);
    }
    setPaused(value);
  });
  running.setPaused(false);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(f.isPortPaused()).toBe(true);
  expect(f.calls).not.toContain('emloop_invoke_main');
  expect(f.host.ready).not.toHaveBeenCalled();
  running.setPaused(false);
  await reachMain(f);
  f.firstFrame();
  await running.startup;
  running.dispose();
});

it('waits for a reentrant native resume before invoking the engine', async () => {
  const f = fixture();
  const running = luantiV1Adapter.boot(f.config, f.host);
  running.setPaused(true);
  await vi.waitFor(() => expect(f.port.setPaused).toHaveBeenCalledWith(true));
  const setPaused = f.port.setPaused.getMockImplementation()!;
  let reentered = false;
  f.port.setPaused.mockImplementation((value) => {
    if (value && !reentered) {
      reentered = true;
      running.setPaused(false);
    }
    setPaused(value);
  });
  running.setPaused(true);
  await reachMain(f);
  expect(f.mainWhilePaused()).toBe(false);
  f.firstFrame();
  await running.startup;
  running.dispose();
});

it('invalidates an active direct native export before releasing quiescence on abort', async () => {
  const f = fixture();
  const adapter = createLuantiAdapter(f.config.runtime);
  const memory = await f.port.open(adapter.callbacks);
  const startup = adapter.launch(memory, f.config.features, [...f.config.packs]);
  await reachMain(f);
  f.firstFrame();
  await startup;
  f.delayZip();
  const controller = new AbortController();
  const order: string[] = [];
  const capture = adapter.capture(
    async (snapshot) => {
      try {
        return await snapshot();
      } finally {
        order.push('release');
      }
    },
    { signal: controller.signal, onUnsafe: () => order.push('unsafe') },
  );
  const rejected = expect(capture).rejects.toMatchObject({ name: 'AbortError' });
  await vi.waitFor(() => expect(f.hasPendingZip()).toBe(true));
  controller.abort();
  await rejected;
  expect(order).toEqual(['unsafe', 'release']);
  await expect(adapter.capture(async (snapshot) => snapshot())).rejects.toThrow('not available');
});

it('cancels quiescence acquisition and rejects a late snapshot callback', async () => {
  const f = fixture();
  const adapter = createLuantiAdapter(f.config.runtime);
  const memory = await f.port.open(adapter.callbacks);
  const startup = adapter.launch(memory, f.config.features, [...f.config.packs]);
  await reachMain(f);
  f.firstFrame();
  await startup;
  const controller = new AbortController();
  let invoke!: () => void;
  let late!: Promise<unknown>;
  const capture = adapter.capture(
    async (snapshot) => {
      await new Promise<void>((resolve) => {
        invoke = resolve;
      });
      late = snapshot();
      return late as never;
    },
    { signal: controller.signal },
  );
  const rejected = expect(capture).rejects.toMatchObject({ name: 'AbortError' });
  controller.abort();
  await rejected;
  await expect(adapter.capture(async (snapshot) => snapshot())).rejects.toThrow('not available');
  invoke();
  await vi.waitFor(() => expect(late).toBeDefined());
  await expect(late).rejects.toThrow('Invalid Luanti snapshot request');
  await expect(adapter.capture(async (snapshot) => snapshot())).resolves.toBeDefined();
});
