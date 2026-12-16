import type { Envelope } from '@ogm/contracts';
import { beforeEach, expect, it, vi } from 'vitest';
import { boot } from './boot.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';

const bridge = vi.hoisted(() => ({
  onMessage: undefined as ((message: Envelope<string, unknown>) => void) | undefined,
  send: vi.fn(),
}));
vi.mock('@ogm/iframe-bridge', () => ({
  openGameBridge: vi.fn((options: { onMessage: (message: Envelope<string, unknown>) => void }) => {
    bridge.onMessage = options.onMessage;
    return { ready: Promise.resolve(), send: bridge.send, close: vi.fn(), request: vi.fn() };
  }),
}));
const message = (id: string, t: string, payload: unknown = {}): Envelope<string, unknown> => ({ v: 1, id, t, payload });
const scene = {
  schemaVersion: 1 as const,
  game: 'counter',
  scene: 'room',
  packAdapter: 'test',
  layers: {},
  objects: {},
  hd2d: {},
};

beforeEach(() => {
  bridge.onMessage = undefined;
  bridge.send.mockReset();
});

async function start(
  hooks: { setMode: (mode: 'play' | 'edit') => void | Promise<void>; applyScene: () => void | Promise<void> },
  loadScene = vi.fn(() => undefined),
) {
  const fixture = createCounterGame();
  fixture.module.manifest = { ...fixture.module.manifest, capabilities: ['live-edit'] };
  const mount = fixture.module.mount;
  fixture.module.mount = async (...args) => ({ ...(await mount(...args)), liveEdit: hooks, loadScene });
  const pending = boot(fixture.module, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(
    message('hello', 'hello', { protocol: 1, capabilities: [], mode: 'play', build: 'draft', playerIndex: 0 }),
  );
  return { ...fixture, runtime: await pending, loadScene };
}

it('waits for a pending live scene before loading another scene', async () => {
  let finish!: () => void;
  const pendingScene = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const { runtime, loadScene } = await start({ setMode() {}, applyScene: () => pendingScene });
  bridge.onMessage!(message('edit', 'mode:edit'));
  bridge.onMessage!(message('apply', 'scene.apply', { doc: scene }));
  bridge.onMessage!(message('load', 'editor.scene.load', { rev: 1, doc: scene }));
  expect(loadScene).not.toHaveBeenCalled();
  finish();
  await vi.waitFor(() => expect(loadScene).toHaveBeenCalledOnce());
  expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'editor.scene.loaded', replyTo: 'load' }));
  runtime.dispose();
});

it('rejects replay seeks and injection during edit without leaving an extra pause', async () => {
  const { runtime } = await start({ setMode() {}, applyScene() {} });
  runtime.hooks.advanceTime(1000);
  bridge.onMessage!(message('edit', 'mode:edit'));
  expect(() => runtime.hooks.renderAt(500)).toThrow('Replay is unavailable during live edit');
  expect(() => runtime.hooks.inject({ playerIndex: 0, tick: 1, source: 'keyboard', actions: { go: true } })).toThrow();
  bridge.onMessage!(message('play', 'mode:play'));
  expect(runtime.clock.paused).toBe(false);
  runtime.dispose();
});

it('disposes a game whose mode hook changes state and then rejects', async () => {
  let changed = false;
  const { runtime, metrics } = await start({
    setMode: async () => {
      changed = true;
      throw new Error('failed');
    },
    applyScene() {},
  });
  bridge.onMessage!(message('edit', 'mode:edit'));
  await vi.waitFor(() => expect(metrics.disposed).toBe(1));
  expect(changed).toBe(true);
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({ t: 'error', payload: expect.objectContaining({ code: 'live_edit_failed' }) }),
  );
  runtime.dispose();
});

it('closes the frame if a room attaches during an asynchronous edit transition', async () => {
  let finish!: () => void;
  const transition = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const { runtime, metrics } = await start({ setMode: () => transition, applyScene() {} });
  bridge.onMessage!(message('edit', 'mode:edit'));
  bridge.onMessage!(message('room', 'net.role', { role: 'host' }));
  expect(metrics.disposed).toBe(1);
  finish();
  await Promise.resolve();
  expect(bridge.send).not.toHaveBeenCalledWith(expect.objectContaining({ t: 'mode.changed', replyTo: 'edit' }));
  runtime.dispose();
});

it('releases pointer lock during Edit and permits it again in Play', async () => {
  const { runtime } = await start({ setMode() {}, applyScene() {} });
  const canvas = document.createElement('canvas');
  let locked: Element | null = null;
  const originalLock = Object.getOwnPropertyDescriptor(document, 'pointerLockElement');
  const originalExit = Object.getOwnPropertyDescriptor(document, 'exitPointerLock');
  Object.defineProperties(document, {
    pointerLockElement: { configurable: true, get: () => locked },
    exitPointerLock: { configurable: true, value: () => (locked = null) },
  });
  Object.defineProperty(canvas, 'requestPointerLock', { value: () => (locked = canvas) });
  try {
    runtime.attachInput({ canvas, mapping: { keyboard: {}, touch: 'stick', gamepad: {}, pointerLock: true } });
    const click = () => canvas.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }));
    click();
    expect(locked).toBe(canvas);
    bridge.onMessage!(message('edit', 'mode:edit'));
    expect(locked).toBeNull();
    click();
    expect(locked).toBeNull();
    bridge.onMessage!(message('play', 'mode:play'));
    click();
    expect(locked).toBe(canvas);
  } finally {
    runtime.dispose();
    if (originalLock) Object.defineProperty(document, 'pointerLockElement', originalLock);
    else Reflect.deleteProperty(document, 'pointerLockElement');
    if (originalExit) Object.defineProperty(document, 'exitPointerLock', originalExit);
    else Reflect.deleteProperty(document, 'exitPointerLock');
  }
});
