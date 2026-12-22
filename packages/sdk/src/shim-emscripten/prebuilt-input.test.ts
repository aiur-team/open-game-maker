import { afterEach, expect, it, vi } from 'vitest';

import type { ActionFrame } from '@ogm/contracts';
import type { ShimHostV1 } from '../shim-core/index.js';
import { manifest } from '../external/boot-test-fixture.js';
import { emscriptenAdapter, emscriptenRuntimeConfigV1Schema } from './index.js';
import { bootEmscripten } from './runtime.js';

const arrow = (name: string, keyCode: number) => ({ code: `Arrow${name}`, key: `Arrow${name}`, keyCode });
const back = { kind: 'key' as const, code: 'Escape', key: 'Escape', keyCode: 27 };
const move = {
  kind: 'stick' as const,
  up: arrow('Up', 38),
  down: arrow('Down', 40),
  left: arrow('Left', 37),
  right: arrow('Right', 39),
};
const config = {
  version: 1 as const,
  sourceRevision: '1'.repeat(40),
  artifactSha256: '2'.repeat(64),
  mount: 'runtime/prebuilt',
  stage: { sourceDir: 'compiled', publicDir: 'public' },
  canvasId: 'game',
  viewport: { width: 320, height: 180 },
  audio: 'openal' as const,
  input: { move, back },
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

type FactoryOptions = {
  ogmKeyboardElement: string;
  ogmKeyboardTarget: HTMLElement;
  preRun: ((module: object) => void)[];
  onRuntimeInitialized(): void;
};

async function boot(extra: { onInputFrame?(): void } = {}) {
  document.body.innerHTML = '<canvas id="game"></canvas>';
  const view = { w: 320, h: 180, dpr: 1, safe: { top: 0, bottom: 0, left: 0, right: 0 } };
  const host = {
    capabilities: new Set<string>(),
    viewport: { current: () => ({ ...view, orientation: 'landscape' as const }), onChange: () => () => undefined },
    settings: { onChange: () => () => undefined },
    onInput: () => () => undefined,
    loadProgress: vi.fn(),
    reportError: vi.fn(),
    ready: vi.fn(),
  } satisfies ShimHostV1<never>;
  let options!: FactoryOptions;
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
      writeFile: vi.fn(),
      unlink: vi.fn(),
    },
    addRunDependency: vi.fn(),
    removeRunDependency: vi.fn(),
    pauseMainLoop: vi.fn(),
    resumeMainLoop: vi.fn(),
    ogmResetFrameTime: vi.fn(),
    ogmDispose: vi.fn(),
  };
  const runtime = bootEmscripten(config, host, {
    ...extra,
    loadClassic: async () => {
      Reflect.set(globalThis, 'FixtureFactory', (value: FactoryOptions) => {
        options = value;
        value.preRun.forEach((callback) => callback(module));
        value.onRuntimeInitialized();
        return module;
      });
    },
  });
  await runtime.startup;
  const engine: string[] = [];
  for (const type of ['keydown', 'keyup'])
    options.ogmKeyboardTarget.addEventListener(type, (event) => {
      const { code, keyCode } = event as KeyboardEvent;
      engine.push(`${type} ${code} ${keyCode}`);
    });
  const hold = (actions: ActionFrame['actions']) => runtime.dispatchInput({ playerIndex: 0, actions });
  return { runtime, options, engine, hold };
}

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(globalThis, 'FixtureFactory');
  vi.unstubAllGlobals();
});

it('presses a stick as four keys, two of them on a diagonal, and lets go in its centre', async () => {
  const { runtime, engine, hold } = await boot();
  hold({ move: { x: 0, y: -1 } });
  hold({ move: { x: 0.7, y: -0.7 } });
  hold({ move: { x: 1, y: 0.1 } });
  expect(engine).toEqual(['keydown ArrowUp 38', 'keydown ArrowRight 39', 'keyup ArrowUp 38']);
  engine.length = 0;
  hold({ move: { x: 0.2, y: 0 } });
  expect(engine).toEqual(['keyup ArrowRight 39']);
  engine.length = 0;
  hold({ move: { x: -1, y: 0 } });
  hold({ back: true });
  expect(engine).toEqual(['keydown ArrowLeft 37', 'keydown Escape 27']);
  engine.length = 0;
  runtime.dispatchInput({ playerIndex: 0, actions: {}, cancelPending: true });
  expect(engine.sort()).toEqual(['keyup ArrowLeft 37', 'keyup Escape 27']);
  runtime.dispose();
});

it('keeps host keys away from the page, whose listeners would read them as a physical keyboard', async () => {
  const seen = vi.fn();
  const listeners = new AbortController();
  for (const target of [window, document])
    target.addEventListener('keydown', seen, { capture: true, signal: listeners.signal });
  const { runtime, options, engine, hold } = await boot();
  hold({ move: { x: 0, y: 1 }, back: true });
  expect(engine).toEqual(['keydown ArrowDown 40', 'keydown Escape 27']);
  expect(seen).not.toHaveBeenCalled();
  expect(options.ogmKeyboardElement).toBe(`#${options.ogmKeyboardTarget.id}`);
  listeners.abort();
  runtime.dispose();
});

it.each([
  { how: 'as a key event', extra: {} },
  { how: 'directly', extra: { onInputFrame: () => undefined } },
])('asks the browser for held-back sound on each press and release the engine takes $how', async ({ extra }) => {
  const resume = vi.fn(async () => undefined);
  class HeldContext extends EventTarget {
    readonly state = 'suspended';
    readonly destination = {};
    readonly resume = resume;
    readonly createGain = () => ({ gain: { value: 0 }, connect() {}, disconnect() {} });
    async close() {}
  }
  vi.stubGlobal('AudioContext', HeldContext);
  const { runtime, hold } = await boot(extra);
  new AudioContext();
  hold({ move: { x: 0.2, y: 0 } });
  expect(resume).not.toHaveBeenCalled();
  hold({ move: { x: 1, y: 0 } });
  expect(resume).toHaveBeenCalledTimes(1);
  hold({ back: true });
  expect(resume).toHaveBeenCalledTimes(2);
  resume.mockClear();
  hold({ move: { x: 0, y: 0 }, back: false });
  expect(resume).toHaveBeenCalled();
  resume.mockClear();
  hold({ move: { x: 0, y: 0 }, back: false });
  expect(resume).not.toHaveBeenCalled();
  runtime.dispose();
});

it('declares stick actions and refuses one key for two directions or actions', () => {
  const actions = emscriptenAdapter.configureManifest({ ...manifest(), inputs: { actions: {} } }, config).inputs
    .actions;
  expect(actions).toMatchObject({ move: 'stick', back: 'button' });
  const parse = (input: unknown) => emscriptenRuntimeConfigV1Schema.safeParse({ ...config, input }).success;
  expect(parse(config.input)).toBe(true);
  expect(parse({ move: { ...move, down: move.up } })).toBe(false);
  expect(parse({ move, look: { kind: 'key', ...move.left } })).toBe(false);
});
