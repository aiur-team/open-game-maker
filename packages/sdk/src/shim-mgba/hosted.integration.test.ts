import { afterEach, expect, it, vi } from 'vitest';

import { bridge, launch, manifest as baseManifest, message } from '../external/boot-test-fixture.js';
import type { ExternalGameAdapter } from '../external/boot.js';
import { makeMemfs } from '../external/storage/test-fixture.js';
import { createMgbaGameAdapter, mgbaAdapter } from './adapter.js';
import { bootMgbaV1, type MgbaV1Config } from './prebuilt.js';

function checkHostedSave(runtime: Awaited<ReturnType<typeof launch>>, flush: ReturnType<typeof vi.fn>) {
  expect(runtime.hooks.renderGameToText()).toMatchObject({
    state: { __ogmExternalSave: { saveSchemaVersion: 1, data: null } },
  });
  expect(runtime.hooks.renderGameToText().stateUnavailable).toBeUndefined();
  runtime.instance.restore({ saveSchemaVersion: 1, data: 'AQID' });
  const state = runtime.hooks.renderGameToText().state;
  expect(state).toEqual({ __ogmExternalSave: { saveSchemaVersion: 1, data: 'AQID' } });
  runtime.instance.restore({ saveSchemaVersion: 1, data: 'BAUG' });
  expect(runtime.hooks.renderGameToText().state).toEqual({ __ogmExternalSave: { saveSchemaVersion: 1, data: 'BAUG' } });
  runtime.hooks.restore({ saveSchemaVersion: 1, data: 'AQID' });
  expect(runtime.hooks.renderGameToText().state).toEqual(state);
  flush.mockImplementationOnce(() => {
    throw new Error('flush failed');
  });
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({
      t: 'error',
      payload: expect.objectContaining({ code: 'save_unavailable' }),
    }),
  );
}

function checkHeldInputs(runtime: Awaited<ReturnType<typeof launch>>, input: ReturnType<typeof vi.fn>) {
  const frame = (tick: number, a: boolean) => {
    message('input.frame', { playerIndex: 0, tick, source: 'gamepad', actions: { a } });
    runtime.clock.advance(20);
  };
  const downs = () => input.mock.calls.filter(([, button, value]) => button === 8 && value === 1).length;
  frame(1, true);
  message('lifecycle.pause', {});
  message('input.frame', { playerIndex: 0, tick: 2, source: 'touch', actions: {} });
  message('lifecycle.resume', {});
  message('input.frame', { playerIndex: 0, tick: 2, source: 'touch', actions: { a: 0 } });
  runtime.clock.advance(20);
  frame(3, true);
  expect(downs()).toBe(1);
  message('lifecycle.pause', {});
  message('input.frame', { playerIndex: 0, tick: 4, source: 'gamepad', actions: {}, cancelPending: true });
  message('lifecycle.resume', {});
  frame(5, true);
  expect(downs()).toBe(2);
  frame(6, false);
  input.mockClear();
  const canvas = document.getElementById('game')!;
  const key = (type: string, code = 'KeyX', repeat = false) =>
    canvas.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, repeat }));
  key('keydown');
  runtime.clock.advance(20);
  message('lifecycle.pause', {});
  const field = document.createElement('input');
  const outsideKey = vi.fn();
  field.addEventListener('keydown', outsideKey);
  document.body.append(field);
  field.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX', bubbles: true, repeat: true }));
  expect(outsideKey).toHaveBeenCalledOnce();
  field.remove();
  message('lifecycle.resume', {});
  runtime.clock.advance(20);
  key('keydown', 'KeyX', true);
  runtime.clock.advance(20);
  expect(downs()).toBe(1);
  key('keyup');
  runtime.clock.advance(20);
  key('keydown');
  runtime.clock.advance(20);
  expect(downs()).toBe(2);
  key('keyup');
  runtime.clock.advance(20);
  input.mockClear();
  key('keydown', 'KeyW');
  runtime.clock.advance(20);
  message('lifecycle.pause', {});
  key('keyup', 'KeyW');
  message('lifecycle.resume', {});
  key('keydown', 'KeyW');
  runtime.clock.advance(20);
  expect(input.mock.calls.filter(([, button, value]) => button === 4 && value === 1)).toHaveLength(2);
  key('keyup', 'KeyW');
  runtime.clock.advance(20);
  input.mockClear();
  key('keydown');
  runtime.clock.advance(20);
  window.dispatchEvent(new Event('blur'));
  frame(8, true);
  expect(downs()).toBe(2);
  frame(9, false);
  expect(input.mock.calls.filter(([, button]) => button === 8).at(-1)).toEqual([0, 8, 0]);
  key('keyup');
}

function checkOpposingDirections(runtime: Awaited<ReturnType<typeof launch>>, input: ReturnType<typeof vi.fn>) {
  const canvas = document.getElementById('game')!;
  const key = (type: string, code: string) => canvas.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }));
  input.mockClear();
  key('keydown', 'KeyW');
  runtime.clock.advance(20);
  key('keydown', 'KeyS');
  runtime.clock.advance(20);
  expect(input.mock.calls.filter(([, button]) => button === 4)).toEqual([
    [0, 4, 1],
    [0, 4, 0],
  ]);
  key('keyup', 'KeyS');
  key('keyup', 'KeyW');
  runtime.clock.advance(20);
}

function checkSameTickRelease(runtime: Awaited<ReturnType<typeof launch>>, input: ReturnType<typeof vi.fn>) {
  input.mockClear();
  const frame = (tick: number, a: boolean) =>
    message('input.frame', { playerIndex: 0, tick, source: 'gamepad', actions: { a } });
  frame(1, true);
  runtime.clock.advance(20);
  message('lifecycle.pause', {});
  message('lifecycle.resume', {});
  runtime.clock.advance(20);
  frame(2, false);
  frame(3, true);
  runtime.clock.advance(20);
  frame(4, false);
  runtime.clock.advance(20);
  expect(input.mock.calls.filter(([, button]) => button === 8)).toEqual([
    [0, 8, 1],
    [0, 8, 0],
    [0, 8, 1],
    [0, 8, 0],
  ]);
}

function checkIgnoredShortcut(runtime: Awaited<ReturnType<typeof launch>>, input: ReturnType<typeof vi.fn>) {
  const canvas = document.getElementById('game')!;
  const frame = (tick: number, a: boolean) => {
    message('input.frame', { playerIndex: 0, tick, source: 'gamepad', actions: { a } });
    runtime.clock.advance(20);
  };
  input.mockClear();
  frame(1, true);
  canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX', bubbles: true, ctrlKey: true }));
  message('lifecycle.pause', {});
  message('input.frame', { playerIndex: 0, tick: 2, source: 'gamepad', actions: { a: false } });
  message('lifecycle.resume', {});
  frame(3, true);
  expect(input.mock.calls.filter(([, button, value]) => button === 8 && value === 1)).toHaveLength(2);
  canvas.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyX', bubbles: true, ctrlKey: true }));
  frame(4, false);
}

function checkCanvasBlur(runtime: Awaited<ReturnType<typeof launch>>, input: ReturnType<typeof vi.fn>) {
  const canvas = document.getElementById('game')!;
  input.mockClear();
  canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX', bubbles: true }));
  runtime.clock.advance(20);
  canvas.dispatchEvent(new FocusEvent('blur'));
  expect(input.mock.calls.filter(([, button]) => button === 8)).toEqual([
    [0, 8, 1],
    [0, 8, 0],
  ]);
}

function checkHeldRemap(runtime: Awaited<ReturnType<typeof launch>>, input: ReturnType<typeof vi.fn>) {
  const canvas = document.getElementById('game')!;
  input.mockClear();
  canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX', bubbles: true }));
  runtime.clock.advance(20);
  message('settings', {
    mute: false,
    volume: 1,
    textScale: 1,
    reduceMotion: false,
    keyboardBindings: { KeyX: 'b', KeyW: 'move.up', KeyS: 'move.down', ControlLeft: 'a' },
  });
  runtime.clock.advance(20);
  expect(input.mock.calls.filter(([, button]) => button === 8)).toEqual([
    [0, 8, 1],
    [0, 8, 0],
  ]);
  canvas.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyX', bubbles: true }));
}

function checkStickDeadzone(runtime: Awaited<ReturnType<typeof launch>>, input: ReturnType<typeof vi.fn>) {
  const frame = (tick: number, y: number) => {
    message('input.frame', { playerIndex: 0, tick, source: 'gamepad', actions: { move: { x: 0, y } } });
    runtime.clock.advance(20);
  };
  input.mockClear();
  frame(1, -1);
  message('lifecycle.pause', {});
  message('input.frame', { playerIndex: 0, tick: 2, source: 'touch', actions: { move: { x: 0, y: -0.2 } } });
  message('lifecycle.resume', {});
  message('input.frame', { playerIndex: 0, tick: 3, source: 'touch', actions: { move: { x: 0, y: -0.2 } } });
  runtime.clock.advance(20);
  frame(4, -1);
  expect(input.mock.calls.filter(([, button, value]) => button === 4 && value === 1)).toHaveLength(1);
  message('lifecycle.pause', {});
  message('input.frame', { playerIndex: 0, tick: 2, source: 'gamepad', actions: { move: { x: 0, y: -0.2 } } });
  message('lifecycle.resume', {});
  frame(5, -1);
  expect(input.mock.calls.filter(([, button, value]) => button === 4 && value === 1)).toHaveLength(2);
  frame(6, 0);
}

async function checkInputDuringRestore(
  runtime: Awaited<ReturnType<typeof launch>>,
  adapter: ExternalGameAdapter,
  input: ReturnType<typeof vi.fn>,
) {
  const restore = adapter.save!.restore.bind(adapter.save);
  let finish: (() => void) | undefined;
  adapter.save!.restore = (save) =>
    new Promise<void>((resolve, reject) => {
      finish = () => {
        try {
          Promise.resolve(restore(save)).then(() => resolve(), reject);
        } catch (error) {
          reject(error);
        }
      };
    });
  input.mockClear();
  bridge.send.mockClear();
  message('input.frame', { playerIndex: 0, tick: 0, source: 'gamepad', actions: { a: true } });
  message('save.restore', { saveSchemaVersion: 1, data: 'BQYH' });
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  expect(runtime.clock.paused).toBe(true);
  message('lifecycle.resume', {});
  message('input.frame', { playerIndex: 0, tick: 1, source: 'gamepad', actions: { a: true } });
  message('input.frame', { playerIndex: 0, tick: 2, source: 'gamepad', actions: { a: false } });
  const canvas = document.getElementById('game')!;
  canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX', bubbles: true }));
  canvas.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyX', bubbles: true }));
  canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'ControlLeft', bubbles: true, ctrlKey: true }));
  canvas.dispatchEvent(new KeyboardEvent('keyup', { code: 'ControlLeft', bubbles: true }));
  finish!();
  await vi.waitFor(() => expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'save.restored' })));
  runtime.clock.advance(20);
  expect(input.mock.calls.filter(([, button, value]) => button === 8 && value === 1)).toHaveLength(0);
  expect(runtime.clock.paused).toBe(false);
  adapter.save!.restore = restore;
}

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(globalThis, 'EJS_Runtime');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('routes START through one host pause and a native button pulse after menu resume', async () => {
  document.body.innerHTML = '<canvas id="game"></canvas>';
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ getExtension: () => null } as never);
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  const input = vi.fn();
  const module = {
    FS: makeMemfs(),
    addRunDependency() {},
    removeRunDependency() {},
    pauseMainLoop() {},
    resumeMainLoop() {},
    ogmResetFrameTime() {},
    ogmDispose() {},
    _simulate_input: input,
    _cmd_savefiles: vi.fn(),
    _refresh_save_files() {},
    _system_restart() {},
    cwrap: () => () => '/data/saves/mGBA/game.srm',
    callMain: vi.fn(() => 0),
    ogmHostInput: false,
  };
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
  const declared = mgbaAdapter.configureManifest(baseManifest(), config);
  const manifest = {
    ...declared,
    controlBindings: { ...declared.controlBindings, KeyW: 'move.up', KeyS: 'move.down', ControlLeft: 'a' },
  };
  const adapter = createMgbaGameAdapter(config, manifest, undefined, (raw, host, options) =>
    bootMgbaV1(raw, host, {
      ...options,
      fetchFile: async () => new Response(Uint8Array.of(1)),
      loadClassic: async () => {
        Reflect.set(
          globalThis,
          'EJS_Runtime',
          async (factory: { preRun: ((value: typeof module) => void)[]; onRuntimeInitialized(): void }) => {
            factory.preRun.forEach((preRun) => preRun(module));
            factory.onRuntimeInitialized();
            return module;
          },
        );
      },
    }),
  );
  const runtime = await launch(adapter, false, manifest);
  try {
    await vi.waitFor(() => expect(runtime.instance.canSaveNow?.()).toBe(true));
    expect(module.ogmHostInput).toBe(true);
    expect(module.callMain).toHaveBeenCalledOnce();
    checkHostedSave(runtime, module._cmd_savefiles);
    checkHeldInputs(runtime, input);
    checkSameTickRelease(runtime, input);
    checkOpposingDirections(runtime, input);
    checkIgnoredShortcut(runtime, input);
    checkCanvasBlur(runtime, input);
    checkHeldRemap(runtime, input);
    checkStickDeadzone(runtime, input);
    await checkInputDuringRestore(runtime, adapter, input);
    message('input.frame', { playerIndex: 0, tick: 1, source: 'gamepad', actions: { start: true } });
    runtime.clock.advance(20);
    expect(bridge.send.mock.calls.filter(([event]) => event.t === 'host.pause')).toHaveLength(1);
    expect(input).not.toHaveBeenCalledWith(0, 3, 1);
    message('lifecycle.pause', {});
    message('navigation.menuResume', {});
    message('lifecycle.resume', {});
    expect(input).toHaveBeenCalledWith(0, 3, 1);
    for (let i = 0; i < 8; i++) runtime.clock.advance(20);
    expect(input.mock.calls.filter(([, button]) => button === 3)).toEqual([
      [0, 3, 1],
      [0, 3, 0],
    ]);
    expect(bridge.send.mock.calls.filter(([event]) => event.t === 'host.pause')).toHaveLength(1);
  } finally {
    runtime.dispose();
  }
});
