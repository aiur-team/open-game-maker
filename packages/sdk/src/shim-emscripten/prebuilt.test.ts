import { afterEach, expect, it, vi } from 'vitest';

import type { ShimHostV1 } from '../shim-core/index.js';
import { bootEmscripten } from './runtime.js';

const config = {
  version: 1 as const,
  sourceRevision: '1'.repeat(40),
  artifactSha256: '2'.repeat(64),
  mount: 'runtime/prebuilt',
  stage: { sourceDir: 'compiled', publicDir: 'public' },
  canvasId: 'game',
  viewport: { width: 320, height: 180 },
  audio: 'openal' as const,
  input: { jump: { kind: 'key' as const, code: 'Space', key: ' ', keyCode: 32 } },
  runtime: {
    kind: 'prebuilt' as const,
    glue: 'fixture.js',
    wasm: 'fixture.wasm',
    factoryGlobal: 'FixtureFactory',
    patches: [],
    pause: 'pauseMainLoop' as const,
    saveRoot: '/save',
    payloads: [{ path: '/game.love', file: 'fixture.love' }],
  },
};

function host() {
  return {
    capabilities: new Set<string>(),
    viewport: {
      current: () => ({
        w: 320,
        h: 180,
        dpr: 1,
        safe: { top: 0, bottom: 0, left: 0, right: 0 },
        orientation: 'landscape' as const,
      }),
      onChange: vi.fn(() => () => undefined),
    },
    settings: { onChange: vi.fn(() => () => undefined) },
    onInput: vi.fn(() => () => undefined),
    loadProgress: vi.fn(),
    reportError: vi.fn(),
    ready: vi.fn(),
  } satisfies ShimHostV1<never>;
}

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(globalThis, 'FixtureFactory');
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('reports progress during a pending factory and stops after disposal', () => {
  vi.useFakeTimers();
  document.body.innerHTML = '<canvas id="game"></canvas>';
  const engineHost = host();
  const runtime = bootEmscripten({ ...config, runtime: { ...config.runtime, payloads: [] } }, engineHost, {
    loadClassic: () => new Promise(() => undefined),
  });
  expect(engineHost.loadProgress).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(30_000);
  expect(engineHost.loadProgress).toHaveBeenCalledTimes(4);
  runtime.dispose();
  vi.advanceTimersByTime(30_000);
  expect(engineHost.loadProgress).toHaveBeenCalledTimes(4);
});

it('reports a memory allocation failure distinctly', async () => {
  document.body.innerHTML = '<canvas id="game"></canvas>';
  const engineHost = host();
  const runtime = bootEmscripten({ ...config, runtime: { ...config.runtime, payloads: [] } }, engineHost, {
    loadClassic: async () => {
      throw new RangeError('WebAssembly.Memory(): could not allocate memory');
    },
  });
  await expect(runtime.startup).rejects.toThrow('could not allocate memory');
  expect(engineHost.reportError).toHaveBeenCalledExactlyOnceWith('startup', 'runtime-out-of-memory');
});

it('holds prebuilt main during startup pause, installs payloads, and resets the clock on resume', async () => {
  history.replaceState(null, '', '/frame-bootstrap/game/build/index.html');
  document.body.innerHTML = '<canvas id="game"></canvas>';
  const originalGamepads = Object.getOwnPropertyDescriptor(navigator, 'getGamepads');
  const physicalGamepads = vi.fn(() => [null]);
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, writable: true, value: physicalGamepads });
  const writeFile = vi.fn();
  const main = vi.fn();
  const module = {
    FS: {
      lstat: () => {
        throw { code: 'ENOENT' };
      },
      isDir: () => false,
      isFile: () => false,
      mkdir: vi.fn(),
      rmdir: vi.fn(),
      readFile: vi.fn(),
      writeFile,
      unlink: vi.fn(),
    },
    addRunDependency: vi.fn(() => {
      dependencies += 1;
    }),
    removeRunDependency: vi.fn(() => {
      dependencies -= 1;
      if (!dependencies) finish();
    }),
    pauseMainLoop: vi.fn(),
    resumeMainLoop: vi.fn(),
    ogmPause: vi.fn(),
    ogmResetFrameTime: vi.fn(),
    ogmSetVolumes: vi.fn(),
    ogmDispose: vi.fn(),
  };
  let dependencies = 0;
  let finish = () => {};
  let factoryOptions: { locateFile(path: string): string } | undefined;
  const runtime = bootEmscripten(config, host(), {
    fetchFile: vi.fn(async () => new Response(Uint8Array.of(7, 8))) as typeof fetch,
    loadClassic: async () => {
      Reflect.set(
        globalThis,
        'FixtureFactory',
        (options: {
          preRun: ((value: typeof module) => void)[];
          onRuntimeInitialized(): void;
          locateFile(path: string): string;
        }) => {
          factoryOptions = options;
          return new Promise((resolve) => {
            finish = () => {
              options.onRuntimeInitialized();
              main();
              resolve(module);
            };
            options.preRun.forEach((callback) => callback(module));
            if (!dependencies) finish();
          });
        },
      );
    },
  });
  expect(navigator.getGamepads()).toEqual([]);
  const nativeEvent = vi.fn();
  window.addEventListener('gamepadconnected', nativeEvent);
  window.dispatchEvent(new Event('gamepadconnected'));
  expect(nativeEvent).not.toHaveBeenCalled();
  runtime.setPaused(true);
  await vi.waitFor(() => expect(module.addRunDependency).toHaveBeenCalledOnce());
  expect(writeFile).toHaveBeenCalledWith('/game.love', Uint8Array.of(7, 8));
  expect(main).not.toHaveBeenCalled();
  expect(factoryOptions!.locateFile('fixture.wasm')).toBe(
    `${location.origin}/frame-bootstrap/game/build/runtime/prebuilt/fixture.wasm`,
  );
  expect(factoryOptions!.locateFile('fixture.love')).toBe(
    `${location.origin}/frame-bootstrap/game/build/runtime/prebuilt/fixture.love`,
  );
  expect(() => factoryOptions!.locateFile('unknown.wasm')).toThrow(/undeclared/i);
  runtime.setPaused(false);
  await runtime.startup;
  expect(main).toHaveBeenCalledOnce();
  expect(module.ogmSetVolumes).toHaveBeenLastCalledWith(1, 1);
  runtime.setPaused(true);
  runtime.setPaused(false);
  expect(module.ogmPause).toHaveBeenCalledOnce();
  expect(module.pauseMainLoop).toHaveBeenCalledOnce();
  expect(module.ogmPause.mock.invocationCallOrder[0]).toBeLessThan(module.pauseMainLoop.mock.invocationCallOrder[0]!);
  expect(module.ogmResetFrameTime).toHaveBeenCalledOnce();
  expect(module.resumeMainLoop).toHaveBeenCalledOnce();
  runtime.dispose();
  expect(module.ogmDispose).toHaveBeenCalledOnce();
  expect(navigator.getGamepads).toBe(physicalGamepads);
  window.dispatchEvent(new Event('gamepadconnected'));
  expect(nativeEvent).toHaveBeenCalledOnce();
  window.removeEventListener('gamepadconnected', nativeEvent);
  if (originalGamepads) Object.defineProperty(navigator, 'getGamepads', originalGamepads);
  else Reflect.deleteProperty(navigator, 'getGamepads');
});

it('reports a pending factory abort and disposes a module that resolves after teardown', async () => {
  document.body.innerHTML = '<canvas id="game"></canvas>';
  const engineHost = host();
  const lateDispose = vi.fn();
  let abort!: () => void;
  let complete!: (value: unknown) => void;
  const runtime = bootEmscripten(config, engineHost, {
    fetchFile: vi.fn(async () => new Response(Uint8Array.of(1))) as typeof fetch,
    loadClassic: async () => {
      Reflect.set(globalThis, 'FixtureFactory', (options: { onAbort(): void }) => {
        abort = options.onAbort;
        return new Promise((resolve) => {
          complete = resolve;
        });
      });
    },
  });
  await vi.waitFor(() => expect(abort).toBeTypeOf('function'));
  abort();
  await expect(runtime.startup).rejects.toThrow('Prebuilt engine aborted');
  expect(engineHost.reportError).toHaveBeenCalledExactlyOnceWith('startup');
  complete({ ogmDispose: lateDispose });
  await vi.waitFor(() => expect(lateDispose).toHaveBeenCalledOnce());
  expect(document.querySelector('[data-ogm-emscripten-canvas]')).toBeNull();
});

it('rejects a factory without the clock and disposal hooks before main', async () => {
  document.body.innerHTML = '<canvas id="game"></canvas>';
  const engineHost = host();
  const main = vi.fn();
  const runtime = bootEmscripten({ ...config, runtime: { ...config.runtime, payloads: [] } }, engineHost, {
    loadClassic: async () => {
      Reflect.set(globalThis, 'FixtureFactory', async (options: { preRun: ((module: object) => void)[] }) => {
        const module = {
          FS: {},
          addRunDependency() {},
          removeRunDependency() {},
          pauseMainLoop() {},
          resumeMainLoop() {},
        };
        options.preRun[0]!(module);
        main();
        return module;
      });
    },
  });
  await expect(runtime.startup).rejects.toThrow('Missing prebuilt pause, clock reset or dispose hook');
  expect(main).not.toHaveBeenCalled();
  expect(engineHost.reportError).toHaveBeenCalledExactlyOnceWith('startup');
});

it('rejects startup when an asynchronous preRun fails outside the factory promise', async () => {
  document.body.innerHTML = '<canvas id="game"></canvas>';
  const engineHost = host();
  const engineDispose = vi.fn();
  const runtime = bootEmscripten({ ...config, runtime: { ...config.runtime, payloads: [] } }, engineHost, {
    loadClassic: async () => {
      Reflect.set(globalThis, 'FixtureFactory', (options: { preRun: ((module: object) => void)[] }) => {
        setTimeout(() => {
          try {
            options.preRun[0]!({ ogmDispose: engineDispose });
          } catch {
            /* Real glue can throw outside its ready promise. */
          }
        }, 0);
        return new Promise(() => undefined);
      });
    },
  });
  await expect(
    Promise.race([
      runtime.startup.then(
        () => 'resolved',
        () => 'rejected',
      ),
      new Promise((resolve) => setTimeout(() => resolve('timed out'), 100)),
    ]),
  ).resolves.toBe('rejected');
  expect(engineHost.reportError).toHaveBeenCalledExactlyOnceWith('startup');
  expect(engineDispose).toHaveBeenCalledOnce();
});

it('does not load classic glue after disposal during a payload fetch', async () => {
  document.body.innerHTML = '<canvas id="game"></canvas>';
  let finish!: (response: Response) => void;
  const fetchFile = vi.fn(
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
  ) as typeof fetch;
  const loadClassic = vi.fn(async () => undefined);
  const runtime = bootEmscripten(config, host(), { fetchFile, loadClassic });
  const settled = runtime.startup.catch((error: unknown) => error);
  runtime.dispose();
  expect(await settled).toMatchObject({ name: 'AbortError' });
  finish(new Response(Uint8Array.of(1)));
  await vi.waitFor(() => expect(fetchFile).toHaveBeenCalledOnce());
  await Promise.resolve();
  expect(loadClassic).not.toHaveBeenCalled();
});

it('never starts main when disposed immediately after releasing a startup hold', async () => {
  document.body.innerHTML = '<canvas id="game"></canvas>';
  const main = vi.fn();
  const disposed = vi.fn();
  let release!: () => void;
  const module = {
    FS: {},
    addRunDependency: vi.fn(),
    removeRunDependency: () => release(),
    pauseMainLoop() {},
    resumeMainLoop() {},
    ogmResetFrameTime() {},
    ogmDispose: disposed,
  };
  const runtime = bootEmscripten({ ...config, runtime: { ...config.runtime, payloads: [] } }, host(), {
    loadClassic: async () => {
      Reflect.set(
        globalThis,
        'FixtureFactory',
        async (options: { preRun: ((value: typeof module) => void)[]; onRuntimeInitialized(): void }) => {
          const pending = new Promise<void>((resolve) => {
            release = resolve;
          });
          options.preRun[0]!(module);
          await pending;
          options.onRuntimeInitialized();
          main();
          return module;
        },
      );
    },
  });
  void runtime.startup.catch(() => undefined);
  runtime.setPaused(true);
  await vi.waitFor(() => expect(module.addRunDependency).toHaveBeenCalledOnce());
  runtime.setPaused(false);
  runtime.dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(main).not.toHaveBeenCalled();
  expect(disposed).toHaveBeenCalledOnce();
});

it('holds main when pause arrives while another startup dependency is pending', async () => {
  document.body.innerHTML = '<canvas id="game"></canvas>';
  const main = vi.fn();
  let release!: () => void;
  let dependencies = 1;
  const module = {
    FS: {},
    addRunDependency: vi.fn(() => {
      dependencies += 1;
    }),
    removeRunDependency: vi.fn(() => {
      dependencies -= 1;
      if (!dependencies) release();
    }),
    pauseMainLoop() {},
    resumeMainLoop() {},
    ogmResetFrameTime() {},
    ogmDispose() {},
  };
  const runtime = bootEmscripten({ ...config, runtime: { ...config.runtime, payloads: [] } }, host(), {
    loadClassic: async () => {
      Reflect.set(
        globalThis,
        'FixtureFactory',
        async (options: { preRun: ((value: typeof module) => void)[]; onRuntimeInitialized(): void }) => {
          const pending = new Promise<void>((resolve) => {
            release = resolve;
          });
          options.preRun[0]!(module);
          await pending;
          options.onRuntimeInitialized();
          main();
          return module;
        },
      );
    },
  });
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  runtime.setPaused(true);
  module.removeRunDependency();
  await Promise.resolve();
  expect(main).not.toHaveBeenCalled();
  runtime.setPaused(false);
  await runtime.startup;
  expect(main).toHaveBeenCalledOnce();
  runtime.dispose();
});

it('pauses and resumes a Browser.mainLoop runtime with its game clock reset', async () => {
  document.body.innerHTML = '<canvas id="game"></canvas>';
  const loop = { pause: vi.fn(), resume: vi.fn() };
  const module = {
    FS: {},
    addRunDependency() {},
    removeRunDependency() {},
    Browser: { mainLoop: loop },
    ogmResetFrameTime: vi.fn(),
    ogmDispose: vi.fn(),
  };
  const runtime = bootEmscripten(
    {
      ...config,
      runtime: { ...config.runtime, pause: 'browserMainLoop', payloads: [] },
    },
    host(),
    {
      loadClassic: async () => {
        Reflect.set(
          globalThis,
          'FixtureFactory',
          async (options: { preRun: ((value: typeof module) => void)[]; onRuntimeInitialized(): void }) => {
            options.preRun[0]!(module);
            options.onRuntimeInitialized();
            return module;
          },
        );
      },
    },
  );
  await runtime.startup;
  runtime.setPaused(true);
  runtime.setPaused(false);
  expect(loop.pause).toHaveBeenCalledOnce();
  expect(module.ogmResetFrameTime).toHaveBeenCalledOnce();
  expect(loop.resume).toHaveBeenCalledOnce();
  expect(module.ogmResetFrameTime.mock.invocationCallOrder[0]).toBeLessThan(loop.resume.mock.invocationCallOrder[0]!);
  runtime.dispose();
  expect(module.ogmDispose).toHaveBeenCalledOnce();
});

it.each([true, false])('disposes an unexpected factory result (preRun called: %s)', async (callPreRun) => {
  document.body.innerHTML = '<canvas id="game"></canvas>';
  const prepared = {
    FS: {},
    addRunDependency() {},
    removeRunDependency() {},
    pauseMainLoop() {},
    resumeMainLoop() {},
    ogmResetFrameTime() {},
    ogmDispose: vi.fn(),
  };
  const returned = { ogmDispose: vi.fn() };
  const runtime = bootEmscripten({ ...config, runtime: { ...config.runtime, payloads: [] } }, host(), {
    loadClassic: async () => {
      Reflect.set(
        globalThis,
        'FixtureFactory',
        async (options: { preRun: ((value: typeof prepared) => void)[]; onRuntimeInitialized(): void }) => {
          if (callPreRun) {
            options.preRun[0]!(prepared);
            options.onRuntimeInitialized();
          }
          return returned;
        },
      );
    },
  });
  await expect(runtime.startup).rejects.toThrow('Prebuilt factory did not initialize');
  expect(returned.ogmDispose).toHaveBeenCalledOnce();
  expect(prepared.ogmDispose).toHaveBeenCalledTimes(callPreRun ? 1 : 0);
});
