import { afterEach, expect, it, vi } from 'vitest';

import type { ShimHostV1 } from '../shim-core/index.js';
import { bootEmscripten } from './runtime.js';

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(globalThis, 'FixtureFactory');
  vi.unstubAllGlobals();
});

it('reports a nonzero native main exit as a startup failure', async () => {
  document.body.innerHTML = '<canvas id="game"></canvas>';
  const module = {
    FS: {},
    addRunDependency() {},
    removeRunDependency() {},
    pauseMainLoop() {},
    resumeMainLoop() {},
    ogmResetFrameTime() {},
    ogmDispose: vi.fn(),
    callMain: vi.fn(() => 7),
  };
  const reportError = vi.fn();
  const host: ShimHostV1<never> = {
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
    loadProgress() {},
    reportError,
    ready() {},
  };
  const runtime = bootEmscripten(
    {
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
        glue: 'fixture.js',
        wasm: 'fixture.wasm',
        factoryGlobal: 'FixtureFactory',
        patches: [],
        pause: 'pauseMainLoop',
        saveRoot: '/save',
        payloads: [],
      },
    },
    host,
    {
      manualMain: true,
      loadClassic: async () => {
        Reflect.set(
          globalThis,
          'FixtureFactory',
          async (options: { preRun: ((value: typeof module) => void)[]; onRuntimeInitialized(): void }) => {
            options.preRun.forEach((preRun) => preRun(module));
            options.onRuntimeInitialized();
            return module;
          },
        );
      },
    },
  );
  await expect(runtime.startup).rejects.toThrow('Prebuilt main exited with status 7');
  expect(reportError).toHaveBeenCalledExactlyOnceWith('startup');
  expect(module.ogmDispose).toHaveBeenCalledOnce();
});

it.each(['resume', 'dispose'] as const)('holds manual main through a late startup pause and %s', async (action) => {
  document.body.innerHTML = '<canvas id="game"></canvas>';
  const module = {
    FS: {},
    addRunDependency() {},
    removeRunDependency() {},
    pauseMainLoop: vi.fn(),
    resumeMainLoop: vi.fn(),
    ogmResetFrameTime: vi.fn(),
    ogmDispose: vi.fn(),
    callMain: vi.fn(() => 0),
  };
  const host: ShimHostV1<never> = {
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
    loadProgress() {},
    ready() {},
  };
  let finish: (() => void) | undefined;
  const runtime = bootEmscripten(
    {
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
        glue: 'fixture.js',
        wasm: 'fixture.wasm',
        factoryGlobal: 'FixtureFactory',
        patches: [],
        pause: 'pauseMainLoop',
        saveRoot: '/save',
        payloads: [],
      },
    },
    host,
    {
      manualMain: true,
      loadClassic: async () => {
        Reflect.set(
          globalThis,
          'FixtureFactory',
          (options: { preRun: ((value: typeof module) => void)[]; onRuntimeInitialized(): void }) =>
            new Promise((resolve) => {
              options.preRun.forEach((preRun) => preRun(module));
              options.onRuntimeInitialized();
              finish = () => resolve(module);
            }),
        );
      },
    },
  );
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  runtime.setPaused(true);
  finish!();
  await Promise.resolve();
  await Promise.resolve();
  expect(module.callMain).not.toHaveBeenCalled();
  expect(module.pauseMainLoop).not.toHaveBeenCalled();
  if (action === 'resume') {
    runtime.setPaused(false);
    await runtime.startup;
    expect(module.callMain).toHaveBeenCalledOnce();
    expect(module.ogmResetFrameTime).not.toHaveBeenCalled();
    runtime.dispose();
  } else {
    const stopped = expect(runtime.startup).rejects.toMatchObject({ name: 'AbortError' });
    runtime.dispose();
    await stopped;
    expect(module.callMain).not.toHaveBeenCalled();
  }
});
