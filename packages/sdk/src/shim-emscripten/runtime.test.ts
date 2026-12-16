// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';

import type { ActionFrame, GameManifest, HostApi, PlayerSettings, Viewport } from '@ogm/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createExternalStorage } from '../external/storage.js';
import { makeMemfs, storageConfig } from '../external/storage/test-fixture.js';
import type { ShimHostV1 } from '../shim-core/index.js';
import { createEmscriptenExternalAdapter } from './external.js';
import { emscriptenAdapter } from './index.js';
import { bootEmscripten, type EmscriptenRuntimeV1 } from './runtime.js';
import { testConfig } from './test-config.js';

type Loader = NonNullable<NonNullable<Parameters<typeof bootEmscripten>[2]>['loadFactory']>;
type Options = Parameters<Awaited<ReturnType<Loader>>['default']>[0];

const portrait: Viewport = {
  w: 390,
  h: 844,
  dpr: 3,
  orientation: 'portrait',
  safe: { top: 40, left: 12, bottom: 24, right: 14 },
};
const landscape: Viewport = {
  w: 844,
  h: 390,
  dpr: 3,
  orientation: 'landscape',
  safe: { top: 8, left: 40, bottom: 18, right: 36 },
};
const frame = (actions: ActionFrame['actions'], playerIndex = 0): ActionFrame => ({
  actions,
  playerIndex,
  source: 'gamepad',
  tick: 1,
});

function fixture() {
  const module = {
    callMain: vi.fn(() => 0),
    _ogm_emscripten_configure: vi.fn(),
    _ogm_emscripten_pause: vi.fn(),
    _ogm_emscripten_audio_backend: vi.fn(() => 0),
    _ogm_emscripten_audio: vi.fn(),
    _ogm_emscripten_resize: vi.fn(),
    _ogm_emscripten_dispose: vi.fn(),
    _ogm_sdl_key: vi.fn(),
    _ogm_sdl_pad_button: vi.fn(),
    _ogm_sdl_pad_axis: vi.fn(),
  };
  const loaded = vi.fn<(options: Options) => Promise<typeof module>>(async () => module);
  const loader = vi.fn<Loader>(async () => ({ default: loaded }));
  const unsubs = [vi.fn(), vi.fn(), vi.fn()] as const;
  const host = {
    capabilities: new Set<string>(),
    viewport: { current: () => portrait, onChange: vi.fn<ShimHostV1<never>['viewport']['onChange']>(() => unsubs[0]) },
    settings: { onChange: vi.fn<ShimHostV1<never>['settings']['onChange']>(() => unsubs[1]) },
    onInput: vi.fn<ShimHostV1<never>['onInput']>(() => unsubs[2]),
    loadProgress: vi.fn(),
    reportError: vi.fn(),
    ready: vi.fn(),
  } satisfies ShimHostV1<never>;
  return { host, module, loader, loaded, unsubs };
}

let runtime: EmscriptenRuntimeV1 | undefined;

beforeEach(() => {
  history.replaceState(null, '', '/d/granted/build/index.html');
  document.body.innerHTML = '<canvas id="test-canvas"></canvas>';
});

afterEach(() => {
  runtime?.dispose();
  runtime = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('uses the current build path, waits for the factory and only signals a presented frame', async () => {
  const { host, module, loader, loaded } = fixture();
  runtime = bootEmscripten(testConfig, host, { loadFactory: loader });
  await runtime.startup;
  const options = loaded.mock.calls[0]![0];
  expect(loader).toHaveBeenCalledWith(`${location.origin}/d/granted/build/runtime/sdl/fixture.mjs`);
  expect(options.noInitialRun).toBe(true);
  expect(options.locateFile('fixture.wasm')).toBe(`${location.origin}/d/granted/build/runtime/sdl/fixture.wasm`);
  expect(options.locateFile('fixture.data')).toMatch(/\/d\/granted\/build\/runtime\/sdl\/fixture\.data$/u);
  expect(() => options.locateFile('https://cdn.invalid/fixture.wasm')).toThrow('Undeclared Emscripten sidecar');
  expect(module.callMain).toHaveBeenCalledExactlyOnceWith([]);
  expect(host.ready).not.toHaveBeenCalled();
  options.ogmFramePresented();
  options.ogmFramePresented();
  expect(host.ready).toHaveBeenCalledOnce();
});

it('holds main on an early pause and then pauses the same engine and audio after startup', async () => {
  const { host, module, loader, loaded } = fixture();
  runtime = bootEmscripten(testConfig, host, { loadFactory: loader });
  runtime.setPaused(true);
  runtime.setVolume({ volume: 0.35, mute: false } as PlayerSettings);
  await vi.waitFor(() => expect(module._ogm_emscripten_configure).toHaveBeenCalledExactlyOnceWith(1));
  expect(module.callMain).not.toHaveBeenCalled();
  expect(host.ready).not.toHaveBeenCalled();
  runtime.setPaused(false);
  await runtime.startup;
  expect(module._ogm_emscripten_audio).toHaveBeenLastCalledWith(0.35, 0);
  const input = host.onInput.mock.calls[0]![0];
  input(frame({ jump: true, confirm: true, aim: { x: 0.5, y: -1 }, slide: 0.25 }));
  input(frame({ jump: true, confirm: true, aim: { x: 0.5, y: -1 }, slide: 0.25 }));
  input(frame({ jump: false }, 1));
  expect(module._ogm_sdl_key.mock.calls).toEqual([[44, 32, 1]]);
  expect(module._ogm_sdl_pad_button.mock.calls).toEqual([[0, 1]]);
  expect(module._ogm_sdl_pad_axis.mock.calls).toEqual([
    [0, 16384],
    [1, -32768],
    [2, 8192],
  ]);
  runtime.setPaused(true);
  input(frame({ jump: true }));
  expect(module._ogm_sdl_key.mock.calls).toEqual([
    [44, 32, 1],
    [44, 32, 0],
  ]);
  expect(module._ogm_sdl_pad_button.mock.calls).toEqual([
    [0, 1],
    [0, 0],
  ]);
  expect(module._ogm_sdl_pad_axis.mock.calls.slice(3)).toEqual([
    [0, 0],
    [1, 0],
    [2, 0],
  ]);
  expect(module._ogm_emscripten_pause.mock.calls).toEqual([[1]]);
  expect(module._ogm_emscripten_audio).toHaveBeenLastCalledWith(0, 1);
  loaded.mock.calls[0]![0].ogmFramePresented();
  expect(host.ready).not.toHaveBeenCalled();
  runtime.setPaused(false);
  expect(module._ogm_emscripten_pause.mock.calls).toEqual([[1], [0]]);
  expect(module._ogm_emscripten_audio).toHaveBeenLastCalledWith(0.35, 0);
  host.settings.onChange.mock.calls[0]![0]({ volume: 0.35, mute: true } as PlayerSettings);
  expect(module._ogm_emscripten_audio).toHaveBeenLastCalledWith(0, 0);
  expect(module.callMain).toHaveBeenCalledOnce();
});

it('cancels pending actions and removes subscriptions when disposed', async () => {
  const { host, module, loader, unsubs } = fixture();
  runtime = bootEmscripten(testConfig, host, { loadFactory: loader });
  await runtime.startup;
  runtime.dispatchInput(frame({ jump: true }));
  runtime.dispatchInput({ ...frame({ jump: true }), cancelPending: true });
  expect(module._ogm_sdl_key.mock.calls).toEqual([
    [44, 32, 1],
    [44, 32, 0],
  ]);
  runtime.dispose();
  runtime.dispose();
  runtime.dispatchInput(frame({ jump: true }));
  expect(module._ogm_sdl_key).toHaveBeenCalledTimes(2);
  expect(module._ogm_emscripten_dispose).toHaveBeenCalledOnce();
  for (const unsubscribe of unsubs) expect(unsubscribe).toHaveBeenCalledOnce();
});

it('fits both safe orientations, caps DPR, and ignores a zero-size resize', async () => {
  const { host, module, loader, loaded } = fixture();
  runtime = bootEmscripten(testConfig, host, { loadFactory: loader });
  await runtime.startup;
  const canvas = loaded.mock.calls[0]![0].canvas;
  const update = host.viewport.onChange.mock.calls[0]![0];
  expect(canvas.width).toBe(728);
  expect(canvas.height).toBe(409);
  expect(canvas.style.left).toBe('12px');
  update(landscape);
  expect(canvas.width).toBe(1294);
  expect(canvas.height).toBe(728);
  expect(canvas.style.top).toBe('8px');
  expect(module._ogm_emscripten_resize.mock.calls).toEqual([
    [728, 409],
    [1294, 728],
  ]);
  update({ ...landscape, w: 0 });
  expect(module._ogm_emscripten_resize).toHaveBeenCalledTimes(2);
});

it('disposes a late factory result without running main', async () => {
  const { host, module } = fixture();
  let resolve!: (value: typeof module) => void;
  const loaded = vi.fn(() => new Promise<typeof module>((done) => (resolve = done)));
  runtime = bootEmscripten(testConfig, host, { loadFactory: async () => ({ default: loaded }) });
  await vi.waitFor(() => expect(loaded).toHaveBeenCalled());
  runtime.dispose();
  resolve(module);
  await runtime.startup;
  expect(module.callMain).not.toHaveBeenCalled();
  expect(module._ogm_emscripten_dispose).toHaveBeenCalledOnce();
  expect(host.ready).not.toHaveBeenCalled();
});

it('fails startup when the compiled audio profile differs or restore is required', async () => {
  const { host, module, loader } = fixture();
  runtime = bootEmscripten({ ...testConfig, audio: 'openal' }, host, { loadFactory: loader });
  await expect(runtime.startup).rejects.toThrow('audio backend does not match config');
  expect(module.callMain).not.toHaveBeenCalled();
  expect(module._ogm_emscripten_dispose).toHaveBeenCalledOnce();
  expect(() =>
    bootEmscripten(testConfig, { ...host, startupRestore: { kind: 'pending', wait: async () => undefined } }),
  ).toThrow('requires the shared shim save backend');
});

it('reports loader rejection and nonzero main exits to the existing host failure path', async () => {
  const { host, module, loader, unsubs } = fixture();
  const failure = new Error('factory unavailable');
  runtime = bootEmscripten(testConfig, host, { loadFactory: async () => Promise.reject(failure) });
  await expect(runtime.startup).rejects.toBe(failure);
  expect(host.reportError).toHaveBeenCalledExactlyOnceWith('startup');
  expect(document.querySelector('[data-ogm-emscripten-canvas]')).toBeNull();
  expect(unsubs[0]).toHaveBeenCalledOnce();
  module.callMain.mockReturnValue(1);
  runtime = bootEmscripten(testConfig, host, { loadFactory: loader });
  await expect(runtime.startup).rejects.toThrow('main exited with status 1');
  expect(host.reportError).toHaveBeenLastCalledWith('startup');
  expect(module._ogm_emscripten_dispose).toHaveBeenCalledOnce();
});

it('rejects direct startup on a pending factory abort and cleans up a late module', async () => {
  const { host, module } = fixture();
  let finish!: () => void;
  const loadFactory: Loader = async () => ({
    default: (options) =>
      new Promise((resolve) => {
        finish = () => resolve(module);
        options.onAbort('private factory error');
      }),
  });
  runtime = bootEmscripten(testConfig, host, { loadFactory });
  const settled = vi.fn();
  void runtime.startup.then(
    () => settled('resolved'),
    () => settled('rejected'),
  );
  await vi.waitFor(() => expect(settled).toHaveBeenCalledExactlyOnceWith('rejected'));
  expect(host.reportError).toHaveBeenCalledExactlyOnceWith('startup');
  finish();
  await vi.waitFor(() => expect(module._ogm_emscripten_dispose).toHaveBeenCalledOnce());
  expect(module.callMain).not.toHaveBeenCalled();
});

it.each(['sync', 'microtask'] as const)('rejects direct startup when main aborts in a %s', async (timing) => {
  const { host, module, loader, loaded } = fixture();
  module.callMain.mockImplementationOnce(() => {
    const abort = () => loaded.mock.calls[0]![0].onAbort('private main error');
    if (timing === 'sync') abort();
    else queueMicrotask(abort);
    return 0;
  });
  runtime = bootEmscripten(testConfig, host, { loadFactory: loader });
  await expect(runtime.startup).rejects.toThrow('The game engine could not start.');
  await vi.waitFor(() => expect(host.reportError).toHaveBeenCalledExactlyOnceWith('startup'));
  expect(module._ogm_emscripten_dispose).toHaveBeenCalledOnce();
});

it('rejects direct startup when a queued viewport callback fails before startup settles', async () => {
  const { host, module, loader } = fixture();
  module._ogm_emscripten_resize
    .mockImplementationOnce(() => undefined)
    .mockImplementationOnce(() => {
      throw new Error('private viewport failure');
    });
  module.callMain.mockImplementationOnce(() => {
    queueMicrotask(() => {
      try {
        host.viewport.onChange.mock.calls[0]![0](landscape);
      } catch {
        // The host delivers this callback outside the startup promise.
      }
    });
    return 0;
  });
  runtime = bootEmscripten(testConfig, host, { loadFactory: loader });
  await expect(runtime.startup).rejects.toThrow('The game engine could not start.');
  expect(host.reportError).toHaveBeenCalledExactlyOnceWith('startup');
  expect(module._ogm_emscripten_dispose).toHaveBeenCalledOnce();
});

it('reports an abort after the first frame and attempts remaining cleanup after a bad unsubscribe', async () => {
  const { host, module, loader, loaded, unsubs } = fixture();
  unsubs[0].mockImplementationOnce(() => {
    throw new Error('viewport cleanup');
  });
  runtime = bootEmscripten(testConfig, host, { loadFactory: loader });
  await runtime.startup;
  const options = loaded.mock.calls[0]![0];
  options.ogmFramePresented();
  options.onAbort('native fault');
  await vi.waitFor(() => expect(host.reportError).toHaveBeenCalledExactlyOnceWith('runtime'));
  expect(module._ogm_emscripten_dispose).toHaveBeenCalledOnce();
  expect(unsubs[1]).toHaveBeenCalledOnce();
  expect(unsubs[2]).toHaveBeenCalledOnce();
  expect(document.querySelector('[data-ogm-emscripten-canvas]')).toBeNull();
});

it.each(['viewport', 'settings', 'input'] as const)(
  'reports and tears down a failing native %s callback',
  async (kind) => {
    const { host, module, loader, loaded, unsubs } = fixture();
    runtime = bootEmscripten(testConfig, host, { loadFactory: loader });
    await runtime.startup;
    loaded.mock.calls[0]![0].ogmFramePresented();
    const failure = new Error(`native ${kind} failed`);
    let trigger: () => void;
    if (kind === 'viewport') {
      module._ogm_emscripten_resize.mockImplementationOnce(() => {
        throw failure;
      });
      trigger = () => host.viewport.onChange.mock.calls[0]![0](landscape);
    } else if (kind === 'settings') {
      module._ogm_emscripten_audio.mockImplementationOnce(() => {
        throw failure;
      });
      trigger = () => host.settings.onChange.mock.calls[0]![0]({ volume: 0.5, mute: false } as PlayerSettings);
    } else {
      module._ogm_sdl_key.mockImplementationOnce(() => {
        throw failure;
      });
      trigger = () => host.onInput.mock.calls[0]![0](frame({ jump: true }));
    }
    expect(trigger).toThrow(failure);
    expect(host.reportError).toHaveBeenCalledExactlyOnceWith('runtime');
    expect(module._ogm_emscripten_dispose).toHaveBeenCalledOnce();
    for (const unsubscribe of unsubs) expect(unsubscribe).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-ogm-emscripten-canvas]')).toBeNull();
  },
);

it('cleans up listeners acquired before a synchronous subscription failure', () => {
  const { host, loader, unsubs } = fixture();
  const error = new Error('settings registration failed');
  host.settings.onChange.mockImplementationOnce(() => {
    throw error;
  });
  expect(() => bootEmscripten(testConfig, host, { loadFactory: loader })).toThrow(error);
  expect(unsubs[0]).toHaveBeenCalledOnce();
  expect(loader).not.toHaveBeenCalled();
  expect(host.reportError).toHaveBeenCalledExactlyOnceWith('startup');
  expect(document.querySelector('[data-ogm-emscripten-canvas]')).toBeNull();
});

it('pauses the engine and reports a terminal fault even if releasing input throws', async () => {
  const { host, loader, module } = fixture();
  runtime = bootEmscripten(testConfig, host, { loadFactory: loader });
  await runtime.startup;
  runtime.dispatchInput(frame({ jump: true }));
  const error = new Error('native key release');
  module._ogm_sdl_key.mockImplementationOnce(() => {
    throw error;
  });
  expect(() => runtime?.setPaused(true)).toThrow(error);
  expect(module._ogm_emscripten_pause).toHaveBeenCalledExactlyOnceWith(1);
  expect(module._ogm_emscripten_dispose).toHaveBeenCalledOnce();
  expect(host.reportError).toHaveBeenCalledExactlyOnceWith('startup');
});

it('adds hosted action kinds while retaining the game control map', () => {
  const manifest = {
    inputs: { actions: { inventory: 'button' }, controls: {} },
    controlBindings: { default: { keyboard: { Space: 'jump' } } },
  } as unknown as GameManifest;
  expect(emscriptenAdapter.configureManifest(manifest, testConfig)).toEqual({
    inputs: {
      actions: {
        inventory: 'button',
        jump: 'button',
        confirm: 'button',
        aim: 'stick',
        slide: 'axis',
        hostPause: 'button',
      },
      controls: {},
    },
    controlBindings: manifest.controlBindings,
    wasmRuntime: { family: 'emscripten' },
  });
  expect(emscriptenAdapter.capabilities).toEqual({ input: true, audio: true, saves: false });
});

it('reads host-restored MEMFS before main and reports a newly closed native checkpoint', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const { saveSchemaVersion, compatibility } = storageConfig;
  const save = { saveSchemaVersion, compatibility, memfs: { root: '/ogm-save', files: ['checkpoint.dat'] } };
  const path = '/ogm-save/checkpoint.dat';
  const before = Uint8Array.of(11, 4, 75);
  const after = Uint8Array.of(64, 15, 8);
  const priorFs = makeMemfs();
  priorFs.mkdir('/ogm-save');
  priorFs.writeFile(path, before);
  const previous = createExternalStorage(save);
  previous.attachMemfs(priorFs);
  const snapshot = await previous.capture();
  previous.dispose();

  const { host, module } = fixture();
  const emit = vi.fn();
  const externalHost = { ...host, events: { emit } } as unknown as HostApi;
  const fs = makeMemfs();
  const loaded = vi.fn<(options: Options) => Promise<typeof module & { FS: typeof fs }>>(async () => ({
    ...module,
    FS: fs,
  }));
  const loadFactory = vi.fn<Loader>(async () => ({ default: loaded }));
  const boot = (
    config: Parameters<typeof bootEmscripten>[0],
    shimHost: ShimHostV1<never>,
    options: Parameters<typeof bootEmscripten>[2],
  ) => bootEmscripten(config, shimHost, { ...options, loadFactory });
  const adapter = createEmscriptenExternalAdapter({ ...testConfig, save }, boot);
  const storage = createExternalStorage(adapter.storage!.config);
  await storage.restore(snapshot);
  const firstFrame = vi.fn();
  const renderedFrame = vi.fn();
  const attachCanvas = vi.fn();
  const fail = vi.fn();
  const readByMain = vi.fn();
  module.callMain.mockImplementationOnce(() => {
    readByMain(fs.readFile(path));
    return 0;
  });
  try {
    await adapter.start({
      host: externalHost,
      firstFrame,
      renderedFrame,
      attachCanvas,
      fail,
      progress: vi.fn(),
      isPaused: () => false,
      signal: new AbortController().signal,
      storage,
    });
    expect(readByMain).toHaveBeenCalledExactlyOnceWith(before);
    expect(attachCanvas).toHaveBeenCalledExactlyOnceWith(document.getElementById(testConfig.canvasId));
    expect(adapter.storage?.canCapture?.()).toBe(false);
    const factoryOptions = loaded.mock.calls[0]![0];
    factoryOptions.ogmFramePresented();
    factoryOptions.ogmFramePresented();
    expect(firstFrame).toHaveBeenCalledOnce();
    expect(renderedFrame).toHaveBeenCalledTimes(2);
    fs.writeFile(path, after);
    factoryOptions.ogmSaveCheckpoint();
    expect(emit).toHaveBeenCalledExactlyOnceWith('checkpoint', {});
    expect(adapter.storage?.canCapture?.()).toBe(true);
    const next = createExternalStorage(save);
    try {
      await next.restore(await storage.capture());
      const reloaded = makeMemfs();
      next.attachMemfs(reloaded);
      expect(reloaded.readFile(path)).toEqual(after);
      expect(next.localStorage).toBeUndefined();
      expect(next.indexedDB).toBeUndefined();
    } finally {
      next.dispose();
    }
    factoryOptions.onAbort('game/build/private-grant');
    await vi.waitFor(() => expect(fail).toHaveBeenCalledOnce());
    expect(fail).toHaveBeenCalledWith(expect.objectContaining({ message: 'The game engine stopped unexpectedly.' }));
  } finally {
    adapter.dispose();
    storage.dispose();
  }
});
