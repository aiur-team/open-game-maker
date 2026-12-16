import { expect, it, onTestFinished, vi } from 'vitest';

import { createEmscriptenExternalAdapter } from '../shim-emscripten/external.js';
import { createEmscriptenGameAdapter, emscriptenAdapter } from '../shim-emscripten/index.js';
import { bootEmscripten } from '../shim-emscripten/runtime.js';
import { testConfig } from '../shim-emscripten/test-config.js';
import { bridge, launch, manifest, message } from './boot-test-fixture.js';
import { createExternalInput } from './input.js';

const config = { ...testConfig, input: { go: testConfig.input.jump!, start: testConfig.input.confirm! } };
const declared = {
  ...manifest(),
  inputs: { actions: { go: 'button' as const, start: 'button' as const, hostPause: 'button' as const } },
};
const errors = () => bridge.send.mock.calls.map(([message]) => message).filter((message) => message.t === 'error');

function nativeFor(phase: string, present: () => void, abort: () => void) {
  return {
    callMain: vi.fn(() => {
      if (phase === 'during first frame') {
        present();
        throw new Error('private main failure');
      }
      if (phase === 'during main') abort();
      if (phase === 'during main microtask') queueMicrotask(abort);
      return 0;
    }),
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
}

it('starts with configured actions alongside extra game-owned manifest actions', async () => {
  const configured = emscriptenAdapter.configureManifest(
    { ...manifest(), inputs: { actions: { go: 'button', start: 'button', inventory: 'button' } } },
    config,
  );
  const adapter = createEmscriptenGameAdapter(config, configured);
  expect(() => createExternalInput(configured, adapter.input, undefined, () => 0)).not.toThrow();
  const start = vi.spyOn(adapter, 'start').mockImplementation(() => undefined);
  const runtime = await launch(adapter, false, configured);
  expect(start).toHaveBeenCalledOnce();
  runtime.dispose();
});

it('reports a failed Emscripten factory once through the host startup failure path', async () => {
  const canvas = document.createElement('canvas');
  canvas.id = config.canvasId;
  document.body.append(canvas);
  onTestFinished(() => canvas.remove());
  const adapter = createEmscriptenExternalAdapter(config, (raw, host, options) =>
    bootEmscripten(raw, host, {
      ...options,
      loadFactory: async () => {
        throw new Error('private factory diagnostics: unique-secret');
      },
    }),
  );
  const runtime = await launch(adapter, false, declared);
  onTestFinished(() => runtime.dispose());
  await vi.waitFor(() => expect(errors()).toHaveLength(1));
  expect(errors()[0].payload).toEqual({ code: 'runtime_failed', message: 'Error: The game engine could not start.' });
  expect(JSON.stringify(bridge.send.mock.calls)).not.toContain('unique-secret');
  expect(runtime.hooks.ready).toBe(false);
});

it('reports a prebuilt allocation failure as out of memory to the host', async () => {
  const prebuilt = {
    version: 1 as const,
    sourceRevision: testConfig.sourceRevision,
    artifactSha256: testConfig.artifactSha256,
    mount: testConfig.mount,
    stage: testConfig.stage,
    canvasId: testConfig.canvasId,
    viewport: testConfig.viewport,
    audio: 'openal' as const,
    input: {},
    runtime: {
      kind: 'prebuilt' as const,
      glue: 'fixture.js',
      wasm: 'fixture.wasm',
      factoryGlobal: 'FixtureFactory',
      patches: [],
      pause: 'pauseMainLoop' as const,
      saveRoot: '/save',
      payloads: [],
    },
  };
  const canvas = document.createElement('canvas');
  canvas.id = prebuilt.canvasId;
  document.body.append(canvas);
  onTestFinished(() => canvas.remove());
  const configured = emscriptenAdapter.configureManifest({ ...manifest(), inputs: { actions: {} } }, prebuilt);
  const adapter = createEmscriptenExternalAdapter(prebuilt, (raw, host, options) =>
    bootEmscripten(raw, host, {
      ...options,
      loadClassic: async () => {
        throw new RangeError('WebAssembly.Memory(): could not allocate memory');
      },
    }),
  );
  const runtime = await launch(adapter, false, configured);
  onTestFinished(() => runtime.dispose());
  await vi.waitFor(() => expect(errors()).toHaveLength(1));
  expect(errors()[0].payload).toMatchObject({ code: 'runtime-out-of-memory' });
});

it('reports an abort even when the factory is pending and disposes a later module', async () => {
  const canvas = document.createElement('canvas');
  canvas.id = config.canvasId;
  document.body.append(canvas);
  onTestFinished(() => canvas.remove());
  const native = {
    callMain: vi.fn(),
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
  let finish!: () => void;
  const adapter = createEmscriptenExternalAdapter(config, (raw, host, options) =>
    bootEmscripten(raw, host, {
      ...options,
      loadFactory: async () => ({
        default: (factory) =>
          new Promise((resolve) => {
            finish = () => resolve(native);
            factory.onAbort('private pending factory error');
          }),
      }),
    }),
  );
  const runtime = await launch(adapter, false, declared);
  onTestFinished(() => runtime.dispose());
  await vi.waitFor(() => expect(errors()).toHaveLength(1));
  expect(errors()[0].payload).toEqual({ code: 'runtime_failed', message: 'Error: The game engine could not start.' });
  expect(bridge.close).toHaveBeenCalledOnce();
  finish();
  await vi.waitFor(() => expect(native._ogm_emscripten_dispose).toHaveBeenCalledOnce());
  expect(native.callMain).not.toHaveBeenCalled();
});

it.each([
  'during factory',
  'during first frame',
  'during main',
  'during main microtask',
  'before first frame',
  'after first frame',
  'render failure',
  'input trap',
  'settings trap',
  'viewport trap',
  'pause trap',
] as const)('reports one native abort %s and disposes the external session', async (phase) => {
  const canvas = document.createElement('canvas');
  canvas.id = config.canvasId;
  document.body.append(canvas);
  onTestFinished(() => canvas.remove());
  let tick!: FrameRequestCallback;
  if (phase === 'input trap') {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      tick = callback;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  }
  let present!: () => void;
  let abort!: () => void;
  const native = nativeFor(
    phase,
    () => present(),
    () => abort(),
  );
  const adapter = createEmscriptenExternalAdapter(config, (raw, host, options) =>
    bootEmscripten(raw, host, {
      ...options,
      loadFactory: async () => ({
        default: async (factory) => {
          present = factory.ogmFramePresented;
          abort = () => factory.onAbort('private engine diagnostics');
          if (phase === 'during factory') abort();
          return native;
        },
      }),
    }),
  );
  const originalStart = adapter.start;
  let adapterStarted!: Promise<void>;
  adapter.start = (context) => (adapterStarted = Promise.resolve(originalStart(context)));
  const runtime = await launch(adapter, false, declared);
  onTestFinished(() => runtime.dispose());
  if (phase === 'during first frame' || phase === 'during main' || phase === 'during main microtask') {
    await vi.waitFor(() => expect(native.callMain).toHaveBeenCalledOnce());
    expect(runtime.hooks.ready).toBe(false);
  } else if (phase !== 'during factory') {
    await vi.waitFor(() => expect(native.callMain).toHaveBeenCalledOnce());
    await adapterStarted;
    if (phase === 'render failure') {
      vi.spyOn(runtime, 'render').mockImplementation(() => {
        throw new Error('unique-native-secret');
      });
      present();
      expect(bridge.close).not.toHaveBeenCalled();
    } else if (phase === 'after first frame') {
      present();
      await vi.waitFor(() => expect(runtime.hooks.ready).toBe(true));
    } else if (phase.endsWith('trap')) {
      present();
      await vi.waitFor(() => expect(runtime.hooks.ready).toBe(true));
      const fail = () => {
        throw new Error('unique-native-secret');
      };
      if (phase === 'input trap') {
        native._ogm_sdl_key.mockImplementationOnce(fail);
        message('input.frame', { playerIndex: 0, tick: 1, source: 'gamepad', actions: { go: true } });
        tick(0);
        tick(20);
      } else if (phase === 'settings trap') {
        native._ogm_emscripten_audio.mockImplementationOnce(fail);
        message('settings', { volume: 0.5, mute: false, textScale: 1, reduceMotion: false });
      } else if (phase === 'viewport trap') {
        native._ogm_emscripten_resize.mockImplementationOnce(fail);
        message('viewport', {
          w: 640,
          h: 480,
          dpr: 1,
          orientation: 'landscape',
          safe: { top: 0, left: 0, right: 0, bottom: 0 },
        });
      } else {
        native._ogm_emscripten_pause.mockImplementationOnce(fail);
        message('lifecycle.pause', {});
      }
    } else expect(runtime.hooks.ready).toBe(false);
    if (phase !== 'render failure' && !phase.endsWith('trap')) abort();
  }
  await vi.waitFor(() => expect(errors()).toHaveLength(1));
  expect(errors()[0].payload).toEqual({
    code: 'runtime_failed',
    message:
      phase === 'render failure' || phase.endsWith('trap') || phase === 'after first frame'
        ? 'Error: The game engine stopped unexpectedly.'
        : 'Error: The game engine could not start.',
  });
  expect(JSON.stringify(bridge.send.mock.calls)).not.toContain('unique-native-secret');
  expect(native._ogm_emscripten_dispose).toHaveBeenCalledOnce();
  expect(bridge.close).toHaveBeenCalledOnce();
});
