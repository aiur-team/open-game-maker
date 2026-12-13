import type { ActionValue, Envelope, HostToGame } from '@ogm/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { bootExternalGame, type ExternalGameAdapter } from './index.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';
import * as testGlobals from '../test/globals.js';
import * as thumbnail from '../saves/thumbnail.js';
import * as standalone from '../shim-mgba/standalone.js';

const bridge = vi.hoisted(() => ({
  onMessage: undefined as ((message: Envelope<string, unknown>) => void) | undefined,
  send: vi.fn(),
  close: vi.fn(),
}));

vi.mock('@ogm/iframe-bridge', () => ({
  openGameBridge: vi.fn((options: { onMessage: (message: Envelope<string, unknown>) => void }) => {
    bridge.onMessage = options.onMessage;
    return {
      ready: Promise.resolve(),
      send: bridge.send,
      close: bridge.close,
      request: vi.fn(),
      stats: () => ({ dropped: { tooLarge: 0, rateLimited: 0, invalid: 0 }, sent: 0, received: 0 }),
    };
  }),
}));

let nextId = 0;
function message<T extends HostToGame['t']>(t: T, payload: Extract<HostToGame, { t: T }>['payload']) {
  bridge.onMessage!({ v: 1, id: `host-${++nextId}`, t, payload });
}

function adapter() {
  const restoreNative = vi.fn();
  const action = vi.fn<(value: ActionValue, player: number) => void>();
  const start = vi.fn<(value: ActionValue, player: number) => void>();
  const engine: ExternalGameAdapter = {
    start: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    dispose: vi.fn(),
    input: {
      disableNativeReaders: vi.fn(() => restoreNative),
      bindings: { go: action, start },
      release: vi.fn(),
      pauseAction: 'start',
    },
  };
  return { engine, action, start, restoreNative };
}

function manifest() {
  return {
    ...createCounterGame().module.manifest,
    inputs: { actions: { go: 'button' as const, start: 'button' as const } },
    saves: false,
  };
}

async function launch(
  engine: ExternalGameAdapter,
  startupHold = false,
  declared = manifest(),
  canvas?: HTMLCanvasElement,
  capabilities: string[] = ['host.pause', 'host.menuResume', 'host.externalGamepadMappings'],
  playerIndex = 0,
  standalonePreview = false,
) {
  const pending = bootExternalGame({
    manifest: declared,
    adapter: engine,
    build: 'test',
    ...(standalonePreview ? {} : { hostOrigin: 'https://app.test' }),
    canvas,
  });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  message('hello', {
    protocol: 1,
    capabilities,
    mode: 'edit',
    build: 'test',
    playerIndex,
    ...(startupHold ? { startupHold: true } : {}),
  });
  return pending;
}

beforeEach(() => {
  bridge.onMessage = undefined;
  bridge.send.mockClear();
  bridge.close.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('external game scaffold', () => {
  it('announces an empty editor and signals the first frame only when the game draws', async () => {
    const { engine, restoreNative } = adapter();
    const runtime = await launch(engine);
    const ready = bridge.send.mock.calls.find(([envelope]) => envelope.t === 'ready')?.[0].payload;
    expect(ready.manifest.capabilities).toContain('external-game');
    expect(ready.manifest.palette).toEqual({ categories: [], items: [] });
    expect(ready.manifest.tools).toEqual([]);
    expect(ready.manifest.controls).toEqual([]);
    expect(runtime.hooks.ready).toBe(false);
    expect(bridge.send.mock.calls.some(([envelope]) => envelope.t === 'load.frame' || envelope.t === 'load.done')).toBe(
      false,
    );
    expect(engine.input.disableNativeReaders).toHaveBeenCalledOnce();
    expect(engine.start).toHaveBeenCalledOnce();
    const context = vi.mocked(engine.start).mock.calls[0]![0];
    context.firstFrame();
    context.firstFrame();
    expect(runtime.hooks.ready).toBe(true);
    expect(bridge.send.mock.calls.filter(([envelope]) => envelope.t === 'load.frame')).toHaveLength(1);
    expect(bridge.send.mock.calls.filter(([envelope]) => envelope.t === 'load.done')).toHaveLength(1);
    runtime.dispose();
    expect(restoreNative).toHaveBeenCalledOnce();
    expect(engine.dispose).toHaveBeenCalledOnce();
  });

  it('forwards real startup progress until disposal', async () => {
    const { engine } = adapter();
    let progress!: (value: { phase: 'boot'; loaded: number; total: number; cachedBytes: number }) => void;
    engine.start = (context) => {
      progress = context.progress;
    };
    const runtime = await launch(engine);
    progress({ phase: 'boot', loaded: 1, total: 3, cachedBytes: 0 });
    expect(
      bridge.send.mock.calls.some(
        ([item]) => item.t === 'load.progress' && item.payload.loaded === 1 && item.payload.total === 3,
      ),
    ).toBe(true);
    runtime.dispose();
    const count = bridge.send.mock.calls.length;
    progress({ phase: 'boot', loaded: 2, total: 3, cachedBytes: 0 });
    expect(bridge.send).toHaveBeenCalledTimes(count);
  });

  it.each([false, true])('captures a single synchronous startup frame with startup hold %s', async (startupHold) => {
    const { engine } = adapter();
    const snapshot = vi.spyOn(thumbnail, 'snapshotReportFrame').mockResolvedValue(undefined);
    engine.start = (context) => {
      context.firstFrame();
      context.renderedFrame();
    };
    const runtime = await launch(engine, startupHold);
    try {
      if (startupHold) {
        expect(snapshot).not.toHaveBeenCalled();
        message('lifecycle.resume', {});
      }
      await vi.waitFor(() => expect(snapshot).toHaveBeenCalledOnce());
    } finally {
      runtime.dispose();
    }
  });

  it('redacts draft credentials from an adapter startup failure', async () => {
    const { engine } = adapter();
    engine.start = () => {
      throw new Error('failed https://games.example/d/game/build/credential-do-not-log/art.png?signature=secret');
    };
    await launch(engine);
    const sent = JSON.stringify(bridge.send.mock.calls);
    expect(sent).not.toContain('credential-do-not-log');
    expect(sent).not.toContain('signature=secret');
    expect(sent).toContain('art.png');
  });

  it('redacts credentials from mount and lifecycle error envelopes', async () => {
    const url = 'https://games.example/d/game/build/credential-do-not-log/art.png?signature=secret';
    const first = adapter();
    first.engine.input.disableNativeReaders = () => {
      throw new Error(`mount failed ${url}`);
    };
    await expect(launch(first.engine)).rejects.toThrow('mount failed');
    const second = adapter();
    second.engine.pause = () => {
      throw new Error(`pause failed ${url}`);
    };
    const runtime = await launch(second.engine);
    message('lifecycle.pause', {});
    const sent = JSON.stringify(bridge.send.mock.calls);
    expect(sent).not.toContain('credential-do-not-log');
    expect(sent).not.toContain('signature=secret');
    expect(sent).toContain('art.png');
    runtime.dispose();
  });

  it('advertises per-context physical gamepad bindings to the host', async () => {
    const { engine } = adapter();
    Object.assign(engine.input, { gamepad: { gameplay: { go: 'rb' }, menu: { go: 'a' } } });
    const runtime = await launch(engine);
    const ready = bridge.send.mock.calls.find(([envelope]) => envelope.t === 'ready')?.[0].payload;
    expect(ready.manifest.inputs.externalGamepadMappings).toEqual({
      gameplay: { go: 'rb' },
      menu: { go: 'a' },
    });
    runtime.dispose();
  });

  it('relays external runtime faults until disposal', async () => {
    const { engine } = adapter();
    const runtime = await launch(engine);
    window.dispatchEvent(new ErrorEvent('error', { message: 'game crashed' }));
    expect(bridge.send.mock.calls.some(([item]) => item.t === 'fault' && item.payload.message === 'game crashed')).toBe(
      true,
    );
    runtime.dispose();
    window.dispatchEvent(new ErrorEvent('error', { message: 'after disposal' }));
    expect(
      bridge.send.mock.calls.some(([item]) => item.t === 'fault' && item.payload.message === 'after disposal'),
    ).toBe(false);
  });

  it('still pauses and disposes the game when releasing input throws', async () => {
    const { engine, restoreNative } = adapter();
    const runtime = await launch(engine);
    vi.mocked(engine.input.release).mockImplementation(() => {
      throw new Error('release failed');
    });
    message('lifecycle.pause', {});
    expect(engine.pause).toHaveBeenCalledOnce();
    expect(() => runtime.dispose()).toThrow('release failed');
    expect(engine.dispose).toHaveBeenCalledOnce();
    expect(restoreNative).toHaveBeenCalledOnce();
  });

  it('delivers a menu resume received during startup after the engine initializes', async () => {
    const { engine, start } = adapter();
    let finish!: () => void;
    engine.start = () => new Promise<void>((resolve) => (finish = resolve));
    const runtime = await launch(engine);
    message('lifecycle.pause', {});
    message('navigation.menuResume', {});
    message('lifecycle.resume', {});
    expect(start).not.toHaveBeenCalled();
    finish();
    await vi.waitFor(() => expect(start).toHaveBeenCalledExactlyOnceWith(true, 0));
    runtime.clock.advance(120);
    expect(start).toHaveBeenLastCalledWith(false, 0);
    runtime.dispose();
  });

  it('maps host input once, reserves Start for host pause, and releases controls on pause', async () => {
    const { engine, action } = adapter();
    const runtime = await launch(engine);
    const frame = (actions: Record<string, ActionValue>) => {
      message('input.frame', { playerIndex: 0, tick: 1, source: 'gamepad', actions });
      runtime.clock.advance(20);
    };
    frame({ go: true, start: true });
    frame({ go: true, start: true });
    expect(action).toHaveBeenCalledExactlyOnceWith(true, 0);
    expect(bridge.send.mock.calls.filter(([envelope]) => envelope.t === 'host.pause')).toHaveLength(1);
    message('lifecycle.pause', {});
    expect(engine.input.release).toHaveBeenCalledOnce();
    expect(engine.pause).toHaveBeenCalledOnce();
    frame({ go: true, start: true });
    expect(action).toHaveBeenCalledOnce();
    message('lifecycle.resume', {});
    runtime.clock.advance(20); // The SDK emits an empty frame before the held gamepad's next update.
    frame({ start: true });
    expect(bridge.send.mock.calls.filter(([envelope]) => envelope.t === 'host.pause')).toHaveLength(1);
    frame({ start: false });
    frame({ start: true });
    expect(bridge.send.mock.calls.filter(([envelope]) => envelope.t === 'host.pause')).toHaveLength(2);
    runtime.dispose();
  });

  it('waits for the startup hold to end before starting the external engine', async () => {
    const { engine } = adapter();
    engine.settings = vi.fn();
    engine.viewport = vi.fn();
    const runtime = await launch(engine, true);
    message('settings', { mute: false, volume: 1, textScale: 1, reduceMotion: false });
    message('viewport', {
      w: 640,
      h: 480,
      dpr: 1,
      orientation: 'landscape',
      safe: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    expect(engine.start).not.toHaveBeenCalled();
    expect(engine.settings).not.toHaveBeenCalled();
    expect(engine.viewport).not.toHaveBeenCalled();
    message('lifecycle.resume', {});
    expect(engine.start).toHaveBeenCalledOnce();
    expect(engine.settings).toHaveBeenCalledOnce();
    expect(engine.viewport).toHaveBeenCalledOnce();
    expect(engine.resume).not.toHaveBeenCalled();
    runtime.dispose();
  });

  it('disables a native reader before startup and restores it after disposal', async () => {
    const { engine, action } = adapter();
    let nativeReader = true;
    engine.input.disableNativeReaders = () => {
      nativeReader = false;
      return () => {
        nativeReader = true;
      };
    };
    engine.start = () => {
      expect(nativeReader).toBe(false);
    };
    const runtime = await launch(engine);
    message('input.frame', { playerIndex: 0, tick: 1, source: 'gamepad', actions: { go: true } });
    if (nativeReader) action(true, 0);
    runtime.clock.advance(20);
    expect(action).toHaveBeenCalledExactlyOnceWith(true, 0);
    runtime.dispose();
    expect(nativeReader).toBe(true);
  });

  it('supports every player index accepted by the host handshake', async () => {
    const { engine, action } = adapter();
    const runtime = await launch(engine, false, manifest(), undefined, undefined, 7);
    message('input.frame', { playerIndex: 7, tick: 1, source: 'gamepad', actions: { go: true } });
    runtime.clock.advance(20);
    expect(action).toHaveBeenCalledWith(true, 7);
    runtime.dispose();
  });

  it('disposes the runtime when attaching its input canvas fails', async () => {
    const { engine, restoreNative } = adapter();
    const canvas = document.createElement('canvas');
    vi.spyOn(canvas, 'addEventListener').mockImplementationOnce(() => {
      throw new Error('canvas failed');
    });
    await expect(launch(engine, false, manifest(), canvas)).rejects.toThrow('canvas failed');
    expect(engine.dispose).toHaveBeenCalledOnce();
    expect(restoreNative).toHaveBeenCalledOnce();
  });

  it('restores native readers once and preserves an error after core boot fails', async () => {
    const { engine, restoreNative } = adapter();
    vi.mocked(restoreNative).mockImplementation(() => {
      throw new Error('restore failed');
    });
    vi.spyOn(testGlobals, 'installGlobals').mockImplementationOnce(() => {
      throw new Error('globals failed');
    });
    await expect(launch(engine)).rejects.toThrow('globals failed');
    expect(engine.dispose).toHaveBeenCalledOnce();
    expect(restoreNative).toHaveBeenCalledOnce();
  });

  it('does not write a placeholder save when a game without saves pauses', async () => {
    const { engine } = adapter();
    const runtime = await launch(engine);
    message('input.frame', { playerIndex: 0, tick: 1, source: 'gamepad', actions: { go: true } });
    runtime.clock.advance(20);
    message('lifecycle.pause', {});
    expect(bridge.send.mock.calls.some(([item]) => item.t === 'save.write')).toBe(false);
    runtime.dispose();
  });

  it('clears a held Start latch when its gamepad disconnects during pause', async () => {
    const { engine } = adapter();
    const runtime = await launch(engine);
    const press = () => {
      message('input.frame', { playerIndex: 0, tick: 1, source: 'gamepad', actions: { start: true } });
      runtime.clock.advance(20);
    };
    press();
    message('lifecycle.pause', {});
    message('input.frame', { playerIndex: 0, tick: 2, source: 'gamepad', actions: { start: false } });
    message('lifecycle.resume', {});
    press();
    expect(bridge.send.mock.calls.filter(([item]) => item.t === 'host.pause')).toHaveLength(2);
    runtime.dispose();
  });

  it('exposes the external simulation probe without enabling snapshots', async () => {
    const { engine } = adapter();
    engine.state = () => ({ tick: 42 });
    const runtime = await launch(engine);
    const ready = bridge.send.mock.calls.find(([item]) => item.t === 'ready')?.[0].payload;
    expect(ready.manifest.capabilities).toContain('external-state-probe');
    expect(runtime.instance.serialize().data).toEqual({ tick: 42 });
    expect(runtime.instance.canSaveNow!()).toBe(false);
    runtime.dispose();
  });

  it.each([
    { build: 'draft', compiledBuild: 'draft' },
    { build: 'published', compiledBuild: 'published' },
    { build: 'test', compiledBuild: 'published' },
  ] as const)('keeps the simulation probe disabled in a $compiledBuild bundle requesting $build', async (builds) => {
    const { build, compiledBuild } = builds;
    vi.stubGlobal('__GM_BUILD__', compiledBuild);
    const { engine } = adapter();
    const probe = vi.fn(() => ({ tick: 42 }));
    engine.state = probe;
    const pending = bootExternalGame({ manifest: manifest(), adapter: engine, build, hostOrigin: 'https://app.test' });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    message('hello', { protocol: 1, capabilities: [], mode: 'play', build: compiledBuild, playerIndex: 0 });
    const runtime = await pending;
    try {
      const ready = bridge.send.mock.calls.find(([item]) => item.t === 'ready')?.[0].payload;
      expect(ready.manifest.capabilities).not.toContain('external-state-probe');
      expect(runtime.instance.serialize().data).toBeNull();
      expect(probe).not.toHaveBeenCalled();
    } finally {
      runtime.dispose();
    }
  });

  it('exposes an external simulation that keeps moving while the SDK clock is paused', async () => {
    const { engine } = adapter();
    let simulationTick = 0;
    engine.state = () => ({ tick: simulationTick });
    engine.pause = () => {}; // An incorrect adapter that leaves its external loop running.
    const runtime = await launch(engine);
    message('lifecycle.pause', {});
    const before = runtime.instance.serialize().data;
    simulationTick += 1;
    const after = runtime.instance.serialize().data;
    expect(after).not.toEqual(before);
    runtime.dispose();
  });

  it('refuses to claim snapshots when the game has no save support', async () => {
    const { engine } = adapter();
    const runtime = await launch(engine);
    message('save.capture', {});
    expect(
      bridge.send.mock.calls.some(([item]) => item.t === 'error' && item.payload.code === 'save_unavailable'),
    ).toBe(true);
    message('save.restore', { saveSchemaVersion: 1, data: null });
    expect(
      bridge.send.mock.calls.some(([item]) => item.t === 'error' && item.payload.code === 'save_unsupported'),
    ).toBe(true);
    runtime.dispose();
  });

  it('delivers Start to the game after the host menu closes and releases it', async () => {
    const { engine, start } = adapter();
    const runtime = await launch(engine);
    window.dispatchEvent(new Event('gm-menu-resume'));
    expect(start).toHaveBeenCalledExactlyOnceWith(true, 0);
    for (let i = 0; i < 8; i++) runtime.clock.advance(20);
    expect(start).toHaveBeenLastCalledWith(false, 0);
    window.dispatchEvent(new Event('gm-menu-resume'));
    runtime.dispose();
    expect(start).toHaveBeenLastCalledWith(false, 0);
  });

  it('releases engine input and disposes when the menu resume binding throws', async () => {
    const { engine, start } = adapter();
    start.mockImplementation(() => {
      throw new Error('Start binding failed');
    });
    const runtime = await launch(engine);
    const suppressUnhandledError = (event: ErrorEvent) => event.preventDefault();
    window.addEventListener('error', suppressUnhandledError);
    try {
      window.dispatchEvent(new Event('gm-menu-resume'));
      expect(engine.input.release).toHaveBeenCalledOnce();
      expect(engine.dispose).toHaveBeenCalledOnce();
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({
          t: 'error',
          payload: { code: 'runtime_failed', message: 'Error: Start binding failed' },
        }),
      );
    } finally {
      window.removeEventListener('error', suppressUnhandledError);
      runtime.dispose();
    }
  });

  it('passes Start directly when the host cannot signal menu resume', async () => {
    const { engine, start } = adapter();
    const runtime = await launch(engine, false, manifest(), undefined, ['host.pause']);
    message('input.frame', { playerIndex: 0, tick: 1, source: 'gamepad', actions: { start: true } });
    runtime.clock.advance(20);
    expect(start).toHaveBeenCalledExactlyOnceWith(true, 0);
    expect(bridge.send.mock.calls.some(([item]) => item.t === 'host.pause')).toBe(false);
    runtime.dispose();
  });

  it('does not reopen pause when Start is released and pressed again inside the host menu', async () => {
    const { engine } = adapter();
    const runtime = await launch(engine);
    const sendStart = (held: boolean) =>
      message('input.frame', { playerIndex: 0, tick: 1, source: 'gamepad', actions: { start: held } });
    sendStart(true);
    runtime.clock.advance(20);
    message('lifecycle.pause', {});
    sendStart(false);
    sendStart(true);
    message('lifecycle.resume', {});
    sendStart(true);
    runtime.clock.advance(20);
    expect(bridge.send.mock.calls.filter(([item]) => item.t === 'host.pause')).toHaveLength(1);
    runtime.dispose();
  });

  it('keeps a repeated keyboard Start held across pause until keyup', async () => {
    const { engine } = adapter();
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    const runtime = await launch(engine, false, { ...manifest(), controlBindings: { Enter: 'start' } }, canvas);
    const key = (type: string, repeat = false) =>
      canvas.dispatchEvent(new KeyboardEvent(type, { code: 'Enter', bubbles: true, repeat }));
    key('keydown');
    runtime.clock.advance(20);
    message('lifecycle.pause', {});
    message('lifecycle.resume', {});
    runtime.clock.advance(20);
    window.dispatchEvent(new Event('blur'));
    key('keydown', true);
    runtime.clock.advance(20);
    expect(bridge.send.mock.calls.filter(([item]) => item.t === 'host.pause')).toHaveLength(1);
    key('keyup');
    runtime.clock.advance(20);
    key('keydown');
    runtime.clock.advance(20);
    expect(bridge.send.mock.calls.filter(([item]) => item.t === 'host.pause')).toHaveLength(2);
    runtime.dispose();
    canvas.remove();
  });

  it('releases the old physical pause key after a keyboard rebind', async ({ onTestFinished }) => {
    const { engine } = adapter();
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    const runtime = await launch(engine, false, { ...manifest(), controlBindings: { Enter: 'start' } }, canvas);
    onTestFinished(() => {
      runtime.dispose();
      canvas.remove();
    });
    const key = (type: string, code: string) => canvas.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }));

    key('keydown', 'Enter');
    message('lifecycle.pause', {});
    message('settings', {
      mute: false,
      volume: 1,
      textScale: 1,
      reduceMotion: false,
      keyboardBindings: { KeyP: 'start' },
    });
    key('keyup', 'Enter');
    message('lifecycle.resume', {});
    key('keydown', 'KeyP');

    expect(bridge.send.mock.calls.filter(([item]) => item.t === 'host.pause')).toHaveLength(2);
  });

  it('keeps pause latched until all held keyboard bindings are released', async ({ onTestFinished }) => {
    const { engine } = adapter();
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    const declared = { ...manifest(), controlBindings: { Enter: 'start', Space: 'start' } };
    const runtime = await launch(engine, false, declared, canvas);
    onTestFinished(() => {
      runtime.dispose();
      canvas.remove();
    });
    const key = (type: string, code: string) => canvas.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }));
    const requests = () => bridge.send.mock.calls.filter(([item]) => item.t === 'host.pause');

    key('keydown', 'Enter');
    message('lifecycle.pause', {});
    key('keydown', 'Space');
    key('keyup', 'Enter');
    message('lifecycle.resume', {});
    key('keydown', 'Enter');
    expect(requests()).toHaveLength(1);

    key('keyup', 'Enter');
    key('keyup', 'Space');
    key('keydown', 'Enter');
    expect(requests()).toHaveLength(2);
  });

  it('rearms keyboard pause when the host takes focus before keyup', async () => {
    const { engine } = adapter();
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    const runtime = await launch(engine, false, { ...manifest(), controlBindings: { Enter: 'start' } }, canvas);
    const press = () => canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true }));
    press();
    message('lifecycle.pause', {});
    window.dispatchEvent(new Event('blur'));
    message('lifecycle.resume', {});
    press();
    expect(bridge.send.mock.calls.filter(([item]) => item.t === 'host.pause')).toHaveLength(2);
    runtime.dispose();
    canvas.remove();
  });

  it('keeps keyboard pause held when a neutral gamepad frame arrives in the menu', async () => {
    const { engine } = adapter();
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    const runtime = await launch(engine, false, { ...manifest(), controlBindings: { Enter: 'start' } }, canvas);
    const key = (type: string, repeat = false) =>
      canvas.dispatchEvent(new KeyboardEvent(type, { code: 'Enter', bubbles: true, repeat }));
    key('keydown');
    runtime.clock.advance(20);
    message('lifecycle.pause', {});
    message('input.frame', { playerIndex: 0, tick: 1, source: 'gamepad', actions: { start: false } });
    message('lifecycle.resume', {});
    key('keydown', true);
    runtime.clock.advance(20);
    expect(bridge.send.mock.calls.filter(([item]) => item.t === 'host.pause')).toHaveLength(1);
    key('keyup');
    key('keydown');
    runtime.clock.advance(20);
    expect(bridge.send.mock.calls.filter(([item]) => item.t === 'host.pause')).toHaveLength(2);
    runtime.dispose();
    canvas.remove();
  });

  it('accepts another Start press after a quick gamepad tap released before the first step', async () => {
    const { engine } = adapter();
    const runtime = await launch(engine);
    const sendStart = (held: boolean) =>
      message('input.frame', { playerIndex: 0, tick: 1, source: 'gamepad', actions: { start: held } });
    sendStart(true);
    sendStart(false);
    runtime.clock.advance(20);
    message('lifecycle.pause', {});
    message('lifecycle.resume', {});
    sendStart(true);
    runtime.clock.advance(20);
    expect(bridge.send.mock.calls.filter(([item]) => item.t === 'host.pause')).toHaveLength(2);
    runtime.dispose();
  });

  it('waits for async initialization after a visible frame before reporting ready', async () => {
    const { engine } = adapter();
    let finish!: () => void;
    engine.start = (context) => {
      context.firstFrame();
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    };
    const runtime = await launch(engine);
    expect(runtime.hooks.ready).toBe(false);
    expect(bridge.send.mock.calls.some(([item]) => item.t === 'load.frame')).toBe(false);
    finish();
    await vi.waitFor(() => expect(runtime.hooks.ready).toBe(true));
    expect(bridge.send.mock.calls.filter(([item]) => item.t === 'load.frame')).toHaveLength(1);
    runtime.dispose();
  });

  it('notifies SDK frame listeners only after the external renderer draws', async () => {
    const { engine } = adapter();
    let renderedFrame!: () => void;
    engine.start = (context) => {
      context.firstFrame();
      renderedFrame = () => context.renderedFrame();
    };
    let callback!: FrameRequestCallback;
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((next: FrameRequestCallback) => {
        callback = next;
        return 1;
      }),
    );
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const runtime = await launch(engine);
    const onFrame = vi.fn();
    runtime.onFrame(onFrame);
    callback(performance.now() + 20);
    expect(onFrame).not.toHaveBeenCalled();
    renderedFrame();
    expect(onFrame).toHaveBeenCalledOnce();
    runtime.dispose();
  });

  it('reports a frame-loop failure and disposes the external engine', async () => {
    const { engine } = adapter();
    engine.input.bindings.go = () => {
      throw new Error('input failed');
    };
    let callback!: FrameRequestCallback;
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((next: FrameRequestCallback) => {
        callback = next;
        return 1;
      }),
    );
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    await launch(engine);
    message('input.frame', { playerIndex: 0, tick: 1, source: 'gamepad', actions: { go: true } });
    callback(100);
    expect(() => callback(120)).not.toThrow();
    expect(
      bridge.send.mock.calls.some(([item]) => item.t === 'error' && item.payload.message.includes('input failed')),
    ).toBe(true);
    expect(engine.dispose).toHaveBeenCalledOnce();
  });

  it('rejects multiplayer and scenario claims the scaffold cannot implement', async () => {
    const { engine } = adapter();
    await expect(
      bootExternalGame({ manifest: { ...manifest(), net: { maxSeats: 2 } }, adapter: engine, build: 'test' }),
    ).rejects.toThrow(/multiplayer/i);
    await expect(
      bootExternalGame({ manifest: { ...manifest(), scenarios: ['opening'] }, adapter: engine, build: 'test' }),
    ).rejects.toThrow(/scenario/i);
    expect(engine.start).not.toHaveBeenCalled();
  });

  it('rejects replay claims until external restoration is available', async () => {
    const { engine } = adapter();
    await expect(
      bootExternalGame({ manifest: { ...manifest(), deterministic: true }, adapter: engine, build: 'test' }),
    ).rejects.toThrow(/replay/i);
    expect(engine.start).not.toHaveBeenCalled();
  });

  it('routes Escape from a dynamically created game to the host once per press', async () => {
    const { engine } = adapter();
    const runtime = await launch(engine);
    const key = (type: string) =>
      window.dispatchEvent(new KeyboardEvent(type, { code: 'Escape', bubbles: true, cancelable: true }));
    key('keydown');
    key('keydown');
    expect(bridge.send.mock.calls.filter(([item]) => item.t === 'host.pause')).toHaveLength(1);
    key('keyup');
    key('keydown');
    expect(bridge.send.mock.calls.filter(([item]) => item.t === 'host.pause')).toHaveLength(2);
    runtime.dispose();
    key('keyup');
    key('keydown');
    expect(bridge.send.mock.calls.filter(([item]) => item.t === 'host.pause')).toHaveLength(2);
  });

  it('requests host pause only once when Escape is also the mapped pause action', async () => {
    const { engine } = adapter();
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    const runtime = await launch(engine, false, { ...manifest(), controlBindings: { Escape: 'start' } }, canvas);
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true, cancelable: true }));
    expect(bridge.send.mock.calls.filter(([item]) => item.t === 'host.pause')).toHaveLength(1);
    runtime.dispose();
    canvas.remove();
  });

  it('delivers mapped Escape to the game when the host has no pause menu', async () => {
    const { engine, start } = adapter();
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    const runtime = await launch(engine, false, { ...manifest(), controlBindings: { Escape: 'start' } }, canvas, []);
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true }));
    runtime.clock.advance(20);
    expect(start).toHaveBeenCalledWith(true, 0);
    canvas.dispatchEvent(new KeyboardEvent('keyup', { code: 'Escape', bubbles: true }));
    runtime.clock.advance(20);
    expect(start).toHaveBeenLastCalledWith(false, 0);
    runtime.dispose();
    canvas.remove();
  });

  it('leaves mapped pause keys in text fields and modified shortcuts alone', async () => {
    const { engine } = adapter();
    const canvas = document.createElement('canvas');
    const field = document.createElement('input');
    document.body.append(canvas, field);
    const runtime = await launch(engine, false, { ...manifest(), controlBindings: { Enter: 'start' } }, canvas);
    field.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true }));
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true, ctrlKey: true }));
    expect(bridge.send.mock.calls.filter(([item]) => item.t === 'host.pause')).toHaveLength(0);
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true }));
    expect(bridge.send.mock.calls.filter(([item]) => item.t === 'host.pause')).toHaveLength(1);
    runtime.dispose();
    canvas.remove();
    field.remove();
  });

  it('keeps existing focus on attach, focuses on pointer use, and removes the focus handler on disposal', async () => {
    const { engine } = adapter();
    const canvas = document.createElement('canvas');
    const field = document.createElement('input');
    document.body.append(canvas, field);
    field.focus();
    const runtime = await launch(engine, false, manifest(), canvas);
    expect(document.activeElement).toBe(field);
    canvas.dispatchEvent(new Event('pointerdown'));
    expect(document.activeElement).toBe(canvas);
    runtime.dispose();
    field.focus();
    canvas.dispatchEvent(new Event('pointerdown'));
    expect(document.activeElement).toBe(field);
    canvas.remove();
    field.remove();
  });

  it('rejects explicit controller mappings when the host cannot honor them', async () => {
    const { engine, restoreNative } = adapter();
    engine.input.gamepad = { gameplay: { go: 'rb' } };
    await expect(launch(engine, false, manifest(), undefined, ['host.pause', 'host.menuResume'])).rejects.toThrow(
      /gamepad mappings/i,
    );
    expect(engine.start).not.toHaveBeenCalled();
    expect(restoreNative).toHaveBeenCalledOnce();
  });

  it('allows keyboard-only standalone preview with explicit host controller mappings', async () => {
    const { engine } = adapter();
    engine.input.gamepad = { gameplay: { go: 'rb' } };
    const install = vi.spyOn(standalone, 'installStandaloneHost').mockImplementation(() => {});
    const runtime = await launch(engine, false, manifest(), undefined, [], 0, true);
    expect(install).toHaveBeenCalledOnce();
    expect(engine.start).toHaveBeenCalledOnce();
    runtime.dispose();
  });

  it('waits for async startup before applying input, settings, viewport, and pause', async () => {
    const { engine, action } = adapter();
    let finish!: () => void;
    engine.start = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    engine.settings = vi.fn();
    engine.viewport = vi.fn();
    let running = true;
    engine.pause = vi.fn(() => {
      running = false;
    });
    engine.resume = vi.fn(() => {
      running = true;
    });
    const runtime = await launch(engine);
    message('settings', { mute: false, volume: 1, textScale: 1, reduceMotion: false });
    message('viewport', {
      w: 640,
      h: 480,
      dpr: 1,
      orientation: 'landscape',
      safe: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    message('input.frame', { playerIndex: 0, tick: 1, source: 'gamepad', actions: { go: true } });
    runtime.clock.advance(20);
    message('lifecycle.pause', {});
    expect(action).not.toHaveBeenCalled();
    expect(engine.settings).not.toHaveBeenCalled();
    expect(engine.viewport).not.toHaveBeenCalled();
    expect(engine.pause).toHaveBeenCalledOnce();
    expect(running).toBe(false);
    finish();
    await vi.waitFor(() => expect(engine.settings).toHaveBeenCalledOnce());
    expect(engine.settings).toHaveBeenCalledOnce();
    expect(engine.viewport).toHaveBeenCalledOnce();
    message('lifecycle.resume', {});
    expect(engine.resume).toHaveBeenCalledOnce();
    runtime.dispose();
  });

  it('accepts a dynamically created canvas and keeps keyboard rebinding and disposal working', async () => {
    const { engine, action } = adapter();
    const canvas = document.createElement('canvas');
    let attached = false;
    engine.start = async (context) => {
      await Promise.resolve();
      context.attachCanvas(canvas);
      attached = true;
    };
    const declared = { ...manifest(), controlBindings: { KeyG: 'go' } };
    const runtime = await launch(engine, false, declared);
    await vi.waitFor(() => expect(attached).toBe(true));
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG', cancelable: true }));
    runtime.clock.advance(20);
    expect(action).toHaveBeenLastCalledWith(true, 0);
    message('settings', {
      mute: false,
      volume: 1,
      textScale: 1,
      reduceMotion: false,
      keyboardBindings: { KeyH: 'go' },
    });
    runtime.clock.advance(20);
    expect(action).toHaveBeenLastCalledWith(false, 0);
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyH', cancelable: true }));
    runtime.clock.advance(20);
    expect(action).toHaveBeenLastCalledWith(true, 0);
    runtime.dispose();
    const key = new KeyboardEvent('keydown', { code: 'KeyH', cancelable: true });
    canvas.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(false);
  });

  it('leaves native canvas touch and pointer gestures to the game', async () => {
    const { engine } = adapter();
    const canvas = document.createElement('canvas');
    const capture = vi.fn();
    canvas.setPointerCapture = capture;
    const runtime = await launch(engine, false, manifest(), canvas);
    const touch = new Event('touchstart', { cancelable: true });
    Object.defineProperty(touch, 'changedTouches', { value: [{ clientX: 2, clientY: 2 }] });
    canvas.dispatchEvent(touch);
    expect(touch.defaultPrevented).toBe(false);
    canvas.dispatchEvent(new Event('pointerdown'));
    expect(capture).not.toHaveBeenCalled();
    runtime.dispose();
  });

  it('disposes resources on pagehide and ignores events after teardown', async () => {
    const { engine, restoreNative } = adapter();
    const runtime = await launch(engine);
    const cached = new Event('pagehide');
    Object.defineProperty(cached, 'persisted', { value: true });
    window.dispatchEvent(cached);
    expect(engine.dispose).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('pagehide'));
    expect(engine.dispose).toHaveBeenCalledOnce();
    expect(restoreNative).toHaveBeenCalledOnce();
    runtime.dispose();
    expect(engine.dispose).toHaveBeenCalledOnce();
  });

  it('cancels pending startup and ignores a late first frame after disposal', async () => {
    const { engine } = adapter();
    const runtime = await launch(engine);
    const context = vi.mocked(engine.start).mock.calls[0]![0];
    runtime.dispose();
    expect(context.signal.aborted).toBe(true);
    context.firstFrame();
    expect(bridge.send.mock.calls.some(([envelope]) => envelope.t === 'load.frame')).toBe(false);
  });

  it('reports an asynchronous startup failure and disposes its partial resources', async () => {
    const { engine, restoreNative } = adapter();
    let signal!: AbortSignal;
    engine.start = (context) => {
      signal = context.signal;
      return Promise.reject(new Error('boot failed'));
    };
    const runtime = await launch(engine);
    await vi.waitFor(() =>
      expect(
        bridge.send.mock.calls.some(
          ([envelope]) => envelope.t === 'error' && envelope.payload.message.includes('boot failed'),
        ),
      ).toBe(true),
    );
    expect(signal.aborted).toBe(true);
    expect(engine.dispose).toHaveBeenCalledOnce();
    expect(restoreNative).toHaveBeenCalledOnce();
    runtime.dispose();
    expect(engine.dispose).toHaveBeenCalledOnce();
  });

  it('rejects missing or undeclared action bindings before starting the game', async () => {
    const { engine } = adapter();
    delete engine.input.bindings.go;
    await expect(bootExternalGame({ manifest: manifest(), adapter: engine, build: 'test' })).rejects.toThrow(/go/);
    engine.input.bindings.extra = vi.fn();
    engine.input.bindings.go = vi.fn();
    await expect(bootExternalGame({ manifest: manifest(), adapter: engine, build: 'test' })).rejects.toThrow(/extra/);
    expect(engine.start).not.toHaveBeenCalled();
  });

  it('refuses a manifest that advertises saves without a save implementation', async () => {
    const { engine } = adapter();
    await expect(
      bootExternalGame({ manifest: { ...manifest(), saves: true }, adapter: engine, build: 'test' }),
    ).rejects.toThrow(/save/i);
    expect(engine.start).not.toHaveBeenCalled();
  });
});
