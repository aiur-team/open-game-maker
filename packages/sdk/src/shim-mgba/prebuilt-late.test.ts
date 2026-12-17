import type { SaveData } from '@ogm/contracts';
import { afterEach, expect, it, vi } from 'vitest';

import { makeMemfs } from '../external/storage/test-fixture.js';
import type { ShimHostV1 } from '../shim-core/contract.js';
import { bootMgbaV1, type MgbaV1Config } from './prebuilt.js';

function fixture(
  onPlaybackStarted?: () => void,
  allowLate = true,
  separate?: { loading: Promise<void>; late: Promise<SaveData<string | null>> },
) {
  document.body.innerHTML = '<canvas id="game"></canvas>';
  const fs = makeMemfs();
  const module = {
    FS: fs,
    addRunDependency() {},
    removeRunDependency() {},
    pauseMainLoop: vi.fn(),
    resumeMainLoop: vi.fn(),
    ogmResetFrameTime() {},
    ogmDispose: vi.fn(),
    _simulate_input() {},
    _cmd_savefiles: vi.fn(),
    _refresh_save_files: vi.fn(),
    _system_restart: vi.fn(),
    _set_ff_ratio() {},
    _toggle_fastforward() {},
    cwrap: () => () => '/data/saves/mGBA/game.srm',
    callMain: vi.fn(() => 0),
  };
  let resolve!: (save: SaveData<string | null>) => void;
  let reject!: (error: Error) => void;
  const pending = new Promise<SaveData<string | null>>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  const releaseHold = vi.fn();
  const reportError = vi.fn();
  const host: ShimHostV1<string | null> = {
    capabilities: new Set(),
    viewport: {
      current: () => ({
        w: 320,
        h: 240,
        dpr: 1,
        orientation: 'landscape',
        safe: { top: 0, right: 0, bottom: 0, left: 0 },
      }),
      onChange: () => () => undefined,
    },
    settings: { onChange: () => () => undefined },
    onInput: () => () => undefined,
    startupRestore: allowLate
      ? { kind: 'pending', wait: () => pending, late: () => separate?.late ?? pending, releaseHold }
      : { kind: 'pending', wait: () => pending },
    loadProgress() {},
    reportError,
    ready() {},
  };
  const config: MgbaV1Config = {
    romPath: '/game.gba',
    restoreWaitMs: 5,
    onPlaybackStarted,
    prebuilt: {
      version: 1,
      sourceRevision: '1'.repeat(40),
      artifactSha256: '2'.repeat(64),
      mount: 'runtime',
      stage: { sourceDir: 'compiled', publicDir: 'public' },
      canvasId: 'game',
      viewport: { width: 240, height: 160 },
      audio: 'openal',
      input: {},
      runtime: {
        kind: 'prebuilt',
        glue: 'mgba.js',
        wasm: 'mgba.wasm',
        factoryGlobal: 'EJS_Runtime',
        patches: [],
        pause: 'pauseMainLoop',
        saveRoot: '/data/saves/mGBA',
        payloads: [{ path: '/game.gba', file: 'game.gba' }],
      },
    },
  };
  const runtime = bootMgbaV1(config, host, {
    fetchFile: async () => new Response(Uint8Array.of(1)),
    loadClassic: async () => {
      await separate?.loading;
      Reflect.set(
        globalThis,
        'EJS_Runtime',
        async (options: { preRun: ((value: typeof module) => void)[]; onRuntimeInitialized(): void }) => {
          options.preRun.forEach((preRun) => preRun(module));
          options.onRuntimeInitialized();
          return module;
        },
      );
    },
  });
  return { fs, module, releaseHold, reportError, resolve, reject, runtime };
}

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(globalThis, 'EJS_Runtime');
  vi.restoreAllMocks();
});

it('boots after a bounded wait and reloads a late SRAM restore while paused', async () => {
  const { fs, module, releaseHold, resolve, runtime } = fixture();
  try {
    await runtime.startup;
    expect(releaseHold).toHaveBeenCalledOnce();
    expect(module.callMain).toHaveBeenCalledOnce();
    resolve({ saveSchemaVersion: 1, data: 'AQID' });
    await vi.waitFor(() => expect(module._system_restart).toHaveBeenCalledOnce());
    expect([...fs.readFile('/data/saves/mGBA/game.srm')]).toEqual([1, 2, 3]);
    expect(module._refresh_save_files).toHaveBeenCalledOnce();
    expect(module.pauseMainLoop).toHaveBeenCalled();
    expect(module.resumeMainLoop).toHaveBeenCalled();
  } finally {
    runtime.dispose();
  }
});

it('ignores a late restore after disposal', async () => {
  const { module, resolve, runtime } = fixture();
  await runtime.startup;
  runtime.dispose();
  resolve({ saveSchemaVersion: 1, data: 'AQID' });
  await Promise.resolve();
  expect(module._system_restart).not.toHaveBeenCalled();
});

it('does not start after timeout when an older host cannot release its restore hold', async () => {
  const remove = vi.spyOn(window, 'removeEventListener');
  const { runtime, module, reportError } = fixture(undefined, false);
  await expect(runtime.startup).rejects.toMatchObject({ name: 'TimeoutError' });
  expect(module.callMain).not.toHaveBeenCalled();
  expect(reportError).toHaveBeenCalledExactlyOnceWith('startup');
  expect(remove).toHaveBeenCalledWith('blur', expect.any(Function));
  runtime.dispose();
});

it('preserves a host pause requested during the late-save reload callback', async () => {
  let calls = 0;
  let pause = () => {};
  const fixtureRuntime = fixture(() => {
    if (++calls === 2) pause();
  });
  const { runtime } = fixtureRuntime;
  pause = () => runtime.setPaused(true);
  try {
    await runtime.startup;
    fixtureRuntime.module.resumeMainLoop.mockClear();
    fixtureRuntime.resolve({ saveSchemaVersion: 1, data: 'AQID' });
    await vi.waitFor(() => expect(fixtureRuntime.module._system_restart).toHaveBeenCalledOnce());
    expect(calls).toBe(2);
    expect(fixtureRuntime.module.pauseMainLoop).toHaveBeenCalled();
    expect(fixtureRuntime.module.resumeMainLoop).not.toHaveBeenCalled();
  } finally {
    runtime.dispose();
  }
});

it('reports a rejected late restore to the direct V1 host', async () => {
  const { runtime, reject, reportError } = fixture();
  try {
    await runtime.startup;
    reject(new Error('host restore failed'));
    await vi.waitFor(() => expect(reportError).toHaveBeenCalledExactlyOnceWith('runtime'));
  } finally {
    runtime.dispose();
  }
});

it('observes a separate late restore rejection while the core is still loading', async () => {
  let finishLoading!: () => void;
  let rejectLate!: (error: Error) => void;
  const loading = new Promise<void>((resolve) => {
    finishLoading = resolve;
  });
  const late = new Promise<SaveData<string | null>>((_resolve, reject) => {
    rejectLate = reject;
  });
  const { runtime, releaseHold, reportError } = fixture(undefined, true, { loading, late });
  try {
    await vi.waitFor(() => expect(releaseHold).toHaveBeenCalledOnce());
    rejectLate(new Error('host restore failed during runtime loading'));
    // The promise must have a rejection handler before yielding to the next task.
    await new Promise((resolve) => setTimeout(resolve, 0));
    finishLoading();
    await runtime.startup;
    await vi.waitFor(() => expect(reportError).toHaveBeenCalledExactlyOnceWith('runtime'));
  } finally {
    finishLoading();
    runtime.dispose();
  }
});

it('reports SRAM polling failures to the direct V1 host', async () => {
  const { runtime, module, reportError } = fixture();
  try {
    await runtime.startup;
    module._cmd_savefiles.mockImplementation(() => {
      throw new Error('save failed');
    });
    runtime.setPaused(true);
    expect(reportError).toHaveBeenCalledExactlyOnceWith('runtime');
  } finally {
    runtime.dispose();
  }
});

it('reports and disposes an engine that fails after the shared startup', async () => {
  const { runtime, module, reportError } = fixture();
  module.resumeMainLoop.mockImplementation(() => {
    throw new Error('native resume failed');
  });
  await expect(runtime.startup).rejects.toThrow('native resume failed');
  expect(reportError).toHaveBeenCalledExactlyOnceWith('startup');
  expect(module.ogmDispose).toHaveBeenCalledOnce();
});
