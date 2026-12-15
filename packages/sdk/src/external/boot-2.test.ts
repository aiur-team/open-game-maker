import { expect, it, vi } from 'vitest';
import { bridge, message, adapter, manifest, launch } from './boot-test-fixture.js';
import { bootExternalGame } from './index.js';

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
  expect(bridge.send.mock.calls.some(([item]) => item.t === 'error' && item.payload.code === 'save_unavailable')).toBe(
    true,
  );
  message('save.restore', { saveSchemaVersion: 1, data: null });
  expect(bridge.send.mock.calls.some(([item]) => item.t === 'error' && item.payload.code === 'save_unsupported')).toBe(
    true,
  );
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
