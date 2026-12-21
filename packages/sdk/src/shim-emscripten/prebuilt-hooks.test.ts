import { afterEach, expect, it, vi } from 'vitest';

import type { ShimHostV1 } from '../shim-core/index.js';
import { bootEmscripten } from './runtime.js';

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(globalThis, 'MgbaFixtureFactory');
  vi.unstubAllGlobals();
});

it('hands a prebuilt family its initialized module before main and routes its input', async () => {
  document.body.innerHTML = '<canvas id="game"></canvas>';
  const order: string[] = [];
  const received: unknown[] = [];
  const module = {
    FS: {},
    addRunDependency() {},
    removeRunDependency() {},
    pauseMainLoop() {},
    resumeMainLoop() {},
    ogmResetFrameTime() {},
    ogmDispose() {},
    callMain() {
      order.push('main');
      return 0;
    },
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
        factoryGlobal: 'MgbaFixtureFactory',
        patches: [],
        pause: 'pauseMainLoop',
        saveRoot: '/save',
        payloads: [],
      },
    },
    host,
    {
      loadClassic: async () => {
        Reflect.set(
          globalThis,
          'MgbaFixtureFactory',
          async (options: {
            parent: HTMLElement;
            noInitialRun: boolean;
            preRun: ((value: typeof module) => void)[];
            onRuntimeInitialized(): void;
          }) => {
            expect(options.parent).toBeInstanceOf(HTMLElement);
            expect(options.noInitialRun).toBe(true);
            options.preRun.forEach((preRun) => preRun(module));
            options.onRuntimeInitialized();
            return module;
          },
        );
      },
      onModuleReady: (value) => {
        expect(value).toBe(module);
        order.push('ready');
      },
      onInputFrame: (frame) => received.push(frame),
      manualMain: true,
    },
  );
  try {
    await runtime.startup;
    expect(order).toEqual(['ready', 'main']);
    runtime.dispatchInput({ playerIndex: 0, actions: { a: true } });
    expect(received).toEqual([{ playerIndex: 0, actions: { a: true } }]);
  } finally {
    runtime.dispose();
  }
});
