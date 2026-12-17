import { afterEach, expect, it, vi } from 'vitest';

import type { ShimHostV1 } from '../shim-core/index.js';
import { makeMemfs } from '../external/storage/test-fixture.js';
import { bootMgbaV1, type MgbaV1Config } from './prebuilt.js';

const config: MgbaV1Config = {
  romPath: '/game.gba',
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
      glue: 'data/cores/mgba_libretro.js',
      wasm: 'data/cores/mgba_libretro.wasm',
      factoryGlobal: 'EJS_Runtime',
      patches: [],
      pause: 'pauseMainLoop',
      saveRoot: '/data/saves/mGBA',
      payloads: [{ path: '/game.gba', file: 'game.gba' }],
    },
  },
};

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(globalThis, 'EJS_Runtime');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('restores SRAM before the ROM, routes keypad input and captures the flushed save', async () => {
  document.body.innerHTML = '<canvas id="game"></canvas>';
  const fs = makeMemfs();
  const input = vi.fn();
  const flush = vi.fn();
  const checkpoint = vi.fn();
  const beforeMain: number[][] = [];
  const module = {
    FS: fs,
    addRunDependency() {},
    removeRunDependency() {},
    pauseMainLoop: vi.fn(),
    resumeMainLoop: vi.fn(),
    ogmResetFrameTime: vi.fn(),
    ogmDispose: vi.fn(),
    _simulate_input: input,
    _cmd_savefiles: flush,
    _refresh_save_files: vi.fn(),
    _system_restart: vi.fn(),
    cwrap: () => () => '/data/saves/mGBA/game.srm',
    callMain: () => {
      beforeMain.push([...fs.readFile('/data/saves/mGBA/game.srm')]);
      return 0;
    },
  };
  const host: ShimHostV1<string | null> = {
    capabilities: new Set(),
    viewport: {
      current: () => ({
        w: 320,
        h: 240,
        dpr: 1,
        safe: { top: 0, bottom: 0, left: 0, right: 0 },
        orientation: 'landscape',
      }),
      onChange: () => () => undefined,
    },
    settings: { onChange: () => () => undefined },
    onInput: () => () => undefined,
    startupRestore: { kind: 'available', save: { saveSchemaVersion: 1, data: 'AQIDBA==' } },
    loadProgress() {},
    ready() {},
  };
  const runtime = bootMgbaV1(config, host, {
    fetchFile: vi.fn(async () => new Response(Uint8Array.of(7, 8))) as typeof fetch,
    checkpoint,
    loadClassic: async () => {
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
  try {
    await runtime.startup;
    expect(beforeMain).toEqual([[1, 2, 3, 4]]);
    runtime.dispatchInput({ tick: 1, source: 'gamepad', playerIndex: 0, actions: { a: true } });
    expect(input).toHaveBeenCalledWith(0, 8, 1);
    window.dispatchEvent(new Event('blur'));
    expect(input).toHaveBeenCalledWith(0, 8, 0);
    runtime.dispatchInput({ tick: 2, source: 'gamepad', playerIndex: 0, actions: { a: true } });
    expect(input.mock.calls.filter(([, button, value]) => button === 8 && value === 1)).toHaveLength(1);
    runtime.dispatchInput({ tick: 3, source: 'gamepad', playerIndex: 0, actions: { a: false } });
    runtime.dispatchInput({ tick: 4, source: 'gamepad', playerIndex: 0, actions: { a: true } });
    expect(input.mock.calls.filter(([, button, value]) => button === 8 && value === 1)).toHaveLength(2);
    runtime.setPaused(true);
    expect(input).toHaveBeenCalledWith(0, 8, 0);
    runtime.setPaused(false);
    fs.writeFile('/data/saves/mGBA/game.srm', Uint8Array.of(5, 6, 7, 8));
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(checkpoint).toHaveBeenCalledOnce();
    expect(runtime.captureSave()).toEqual({ saveSchemaVersion: 1, data: 'BQYHCA==' });
    expect(flush).toHaveBeenCalled();
  } finally {
    runtime.dispose();
  }
  document.dispatchEvent(new Event('visibilitychange'));
  expect(checkpoint).toHaveBeenCalledOnce();
  expect(module.ogmDispose).toHaveBeenCalledOnce();
});
