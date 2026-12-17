import { expect, it, vi } from 'vitest';
import { bridge, message, adapter, manifest, launch } from './boot-test-fixture.js';
import { bootExternalGame } from './index.js';
import * as standalone from '../shim-mgba/standalone.js';
import { alternateKeyCode } from '../shim-core/web/keys.js';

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

it('routes opted-in arrow aliases through host input and later keyboard remapping', async () => {
  const { engine, action, start } = adapter();
  engine.input.keyboardAlias = alternateKeyCode;
  const canvas = document.createElement('canvas');
  const runtime = await launch(engine, false, { ...manifest(), controlBindings: { ArrowUp: 'go' } }, canvas, []);
  try {
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'Numpad8' }));
    runtime.clock.advance(20);
    expect(action).toHaveBeenLastCalledWith(true, 0);
    canvas.dispatchEvent(new KeyboardEvent('keyup', { code: 'Numpad8' }));
    runtime.clock.advance(20);
    expect(action).toHaveBeenLastCalledWith(false, 0);
    message('settings', {
      mute: false,
      volume: 1,
      textScale: 1,
      reduceMotion: false,
      keyboardBindings: { Numpad8: 'go' },
    });
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp' }));
    runtime.clock.advance(20);
    expect(action).toHaveBeenLastCalledWith(true, 0);
    canvas.dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowUp' }));
    message('settings', {
      mute: false,
      volume: 1,
      textScale: 1,
      reduceMotion: false,
      keyboardBindings: { ArrowUp: 'go', Numpad8: 'start' },
    });
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'Numpad8' }));
    runtime.clock.advance(20);
    expect(start).toHaveBeenLastCalledWith(true, 0);
  } finally {
    runtime.dispose();
  }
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
