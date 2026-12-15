import type { ActionValue } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';
import { bridge, message, adapter, manifest, launch } from './boot-test-fixture.js';
import { bootExternalGame } from './index.js';
import * as testGlobals from '../test/globals.js';
import * as thumbnail from '../saves/thumbnail.js';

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
  expect(bridge.send.mock.calls.some(([item]) => item.t === 'fault' && item.payload.message === 'after disposal')).toBe(
    false,
  );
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
