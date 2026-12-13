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

const message = (id: string, t: string, payload: unknown = {}): Envelope<string, unknown> => ({
  v: 1,
  id,
  t,
  payload,
});
// Imported games may have a registered scene slug different from the manifest id.
const scene = {
  schemaVersion: 1,
  game: 'registered-slug',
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

it('holds simulation while rendering and applies a live scene without reopening the game', async () => {
  const game = createCounterGame().module;
  game.manifest = { ...game.manifest, capabilities: ['live-edit'] };
  const applyScene = vi.fn();
  const setMode = vi.fn();
  const mount = game.mount;
  game.mount = async (...args) => ({ ...(await mount(...args)), liveEdit: { setMode, applyScene } });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(
    message('hello', 'hello', { protocol: 1, capabilities: [], mode: 'play', build: 'draft', playerIndex: 0 }),
  );
  const runtime = await pending;
  runtime.clock.advance(100);
  const tick = runtime.clock.tick;
  bridge.onMessage!(message('edit', 'mode:edit'));
  runtime.clock.advance(100);
  expect(runtime.clock.tick).toBe(tick);
  const render = vi.fn();
  runtime.onFrame(render);
  (runtime as typeof runtime & { render(): void }).render();
  expect(render).toHaveBeenCalledOnce();
  bridge.onMessage!(message('scene', 'scene.apply', { doc: scene }));
  expect(applyScene).toHaveBeenCalledWith(scene);
  expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'scene.applied', replyTo: 'scene' }));
  bridge.onMessage!(message('play', 'mode:play'));
  runtime.clock.advance(100);
  expect(runtime.clock.tick).toBeGreaterThan(tick);
  expect(setMode.mock.calls.map(([mode]) => mode)).toEqual(['edit', 'play']);
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({ t: 'mode.changed', replyTo: 'edit', payload: { mode: 'edit', ok: true } }),
  );
  runtime.dispose();
});

it('does not resume an ordinary pause when switching back to play', async () => {
  const game = createCounterGame().module;
  game.manifest = { ...game.manifest, capabilities: ['live-edit'] };
  const mount = game.mount;
  game.mount = async (...args) => ({ ...(await mount(...args)), liveEdit: { setMode: vi.fn(), applyScene: vi.fn() } });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(
    message('hello', 'hello', { protocol: 1, capabilities: [], mode: 'play', build: 'draft', playerIndex: 0 }),
  );
  const runtime = await pending;
  bridge.onMessage!(message('edit', 'mode:edit'));
  expect(runtime.clock.paused).toBe(true);
  bridge.onMessage!(message('pause', 'lifecycle.pause'));
  bridge.onMessage!(message('play', 'mode:play'));
  expect(runtime.clock.paused).toBe(true);
  bridge.onMessage!(message('resume', 'lifecycle.resume'));
  expect(runtime.clock.paused).toBe(false);
  runtime.dispose();
});

it('runs the transient arena without releasing the retained live-edit session', async () => {
  const game = createCounterGame().module;
  game.manifest = {
    ...game.manifest,
    capabilities: ['live-edit'],
    editorPanels: [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }],
  };
  const setMode = vi.fn();
  const mount = game.mount;
  game.mount = async (...args) => ({
    ...(await mount(...args)),
    editorArena: vi.fn(),
    liveEdit: { setMode, applyScene: vi.fn() },
  });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(
    message('hello', 'hello', { protocol: 1, capabilities: [], mode: 'play', build: 'draft', playerIndex: 0 }),
  );
  const runtime = await pending;
  try {
    runtime.clock.advance(100);
    const originalTick = runtime.clock.tick;
    bridge.onMessage!(message('edit', 'mode:edit'));
    bridge.onMessage!(message('arena-edit', 'editor.arena', { phase: 'edit', layout: [] }));
    expect(runtime.clock.advance(100)).toBe(0);

    bridge.onMessage!(message('arena-play', 'editor.arena', { phase: 'play', layout: [] }));
    bridge.onMessage!(message('arena-mode', 'mode.set', { mode: 'play' }));
    runtime.clock.advance(100);
    expect(runtime.clock.tick).toBeGreaterThan(originalTick);

    bridge.onMessage!(message('too-early', 'mode:play'));
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'mode.changed',
        replyTo: 'too-early',
        payload: expect.objectContaining({ ok: false }),
      }),
    );
    expect(setMode.mock.calls).toEqual([['edit']]);

    bridge.onMessage!(message('arena-close', 'editor.arena', { phase: 'close', layout: [] }));
    expect(runtime.clock.tick).toBe(originalTick);
    expect(runtime.clock.advance(100)).toBe(0);
    bridge.onMessage!(message('play', 'mode:play'));
    expect(runtime.clock.advance(100)).toBeGreaterThan(0);
    expect(setMode.mock.calls).toEqual([['edit'], ['play']]);
  } finally {
    runtime.dispose();
  }
});

it.each([false, true])(
  'keeps lifecycle pause ordered during Arena recovery (resume before retry: %s)',
  async (resumeBeforeRetry) => {
    const game = createCounterGame().module;
    game.manifest = {
      ...game.manifest,
      capabilities: ['live-edit'],
      editorPanels: [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }],
    };
    let refuseClose = true;
    const mount = game.mount;
    game.mount = async (...args) => ({
      ...(await mount(...args)),
      editorArena: ({ phase }) => {
        if (phase === 'close' && refuseClose) throw new Error('rollback failed');
      },
      liveEdit: { setMode: vi.fn(), applyScene: vi.fn() },
    });
    const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(
      message('hello', 'hello', { protocol: 1, capabilities: [], mode: 'play', build: 'draft', playerIndex: 0 }),
    );
    const runtime = await pending;
    try {
      bridge.onMessage!(message('edit', 'mode:edit'));
      bridge.onMessage!(message('arena-edit', 'editor.arena', { phase: 'edit', layout: [] }));
      bridge.onMessage!(message('arena-close', 'editor.arena', { phase: 'close', layout: [], operationId: 'close' }));
      bridge.onMessage!(message('pause', 'lifecycle.pause'));
      if (resumeBeforeRetry) bridge.onMessage!(message('early-resume', 'lifecycle.resume'));
      refuseClose = false;
      bridge.onMessage!(message('retry', 'editor.arena', { phase: 'close', layout: [], operationId: 'retry' }));
      expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'editor.arenaApplied', replyTo: 'retry' }));
      expect(runtime.clock.advance(100)).toBe(0);
      bridge.onMessage!(message('play', 'mode:play'));
      if (!resumeBeforeRetry) {
        expect(runtime.clock.advance(100)).toBe(0);
        bridge.onMessage!(message('resume', 'lifecycle.resume'));
      }
      expect(runtime.clock.advance(100)).toBeGreaterThan(0);
    } finally {
      runtime.dispose();
    }
  },
);

it('takes the Arena snapshot after in-flight edits and refuses new scene changes until rollback', async () => {
  const game = createCounterGame().module;
  game.manifest = {
    ...game.manifest,
    capabilities: ['live-edit'],
    editorPanels: [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }],
  };
  const editorArena = vi.fn();
  let finishScene!: () => void;
  const firstScene = new Promise<void>((resolve) => {
    finishScene = resolve;
  });
  const mount = game.mount;
  game.mount = async (...args) => {
    const instance = await mount(...args);
    return {
      ...instance,
      editorArena,
      liveEdit: {
        setMode: vi.fn(),
        async applyScene(doc) {
          if (doc.scene === 'room') await firstScene;
          const saved = instance.serialize();
          instance.restore({ ...saved, data: { ...saved.data, counter: doc.scene === 'room' ? 42 : 99 } });
        },
      },
    };
  };
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(
    message('hello', 'hello', { protocol: 1, capabilities: [], mode: 'play', build: 'draft', playerIndex: 0 }),
  );
  const runtime = await pending;
  try {
    bridge.onMessage!(message('edit', 'mode:edit'));
    bridge.onMessage!(message('first-scene', 'scene.apply', { doc: scene }));
    bridge.onMessage!(message('arena-edit', 'editor.arena', { phase: 'edit', layout: [] }));
    expect(editorArena).not.toHaveBeenCalled();
    finishScene();
    await vi.waitFor(() => expect(editorArena).toHaveBeenCalledExactlyOnceWith({ phase: 'edit', layout: [] }));
    const nextScene = { ...scene, scene: 'cave' };
    bridge.onMessage!(message('pending-scene', 'scene.apply', { doc: nextScene }));
    await vi.waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({
          t: 'scene.applied',
          replyTo: 'pending-scene',
          payload: expect.objectContaining({ ok: false }),
        }),
      ),
    );
    expect(runtime.instance.serialize().data.counter).toBe(42);
    bridge.onMessage!(message('arena-close', 'editor.arena', { phase: 'close', layout: [] }));
    await vi.waitFor(() => expect(editorArena).toHaveBeenLastCalledWith({ phase: 'close', layout: [] }));
    expect(runtime.instance.serialize().data.counter).toBe(42);
    bridge.onMessage!(message('retried-scene', 'scene.apply', { doc: nextScene }));
    await vi.waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ t: 'scene.applied', replyTo: 'retried-scene', payload: { ok: true } }),
      ),
    );
    expect(runtime.instance.serialize().data.counter).toBe(99);
  } finally {
    runtime.dispose();
  }
});

it('rejects scene updates until the live edit hold is active', async () => {
  const game = createCounterGame().module;
  game.manifest = { ...game.manifest, capabilities: ['live-edit'] };
  const applyScene = vi.fn();
  const mount = game.mount;
  game.mount = async (...args) => ({ ...(await mount(...args)), liveEdit: { setMode: vi.fn(), applyScene } });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(
    message('hello', 'hello', { protocol: 1, capabilities: [], mode: 'play', build: 'draft', playerIndex: 0 }),
  );
  const runtime = await pending;
  bridge.onMessage!(message('legacy', 'mode.set', { mode: 'edit' }));
  bridge.onMessage!(message('scene-early', 'scene.apply', { doc: scene }));
  expect(applyScene).not.toHaveBeenCalled();
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({
      t: 'scene.applied',
      replyTo: 'scene-early',
      payload: expect.objectContaining({ ok: false }),
    }),
  );
  runtime.dispose();
});

it('finishes an asynchronous scene edit before applying an entity edit or resuming play', async () => {
  const { module: game, metrics } = createCounterGame();
  game.manifest = { ...game.manifest, capabilities: ['live-edit'] };
  let finish!: () => void;
  const applyScene = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const setMode = vi.fn();
  const mount = game.mount;
  game.mount = async (...args) => ({ ...(await mount(...args)), liveEdit: { setMode, applyScene } });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(
    message('hello', 'hello', { protocol: 1, capabilities: [], mode: 'play', build: 'draft', playerIndex: 0 }),
  );
  const runtime = await pending;
  try {
    bridge.onMessage!(message('edit', 'mode:edit'));
    await vi.waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'mode.changed', replyTo: 'edit' })),
    );
    bridge.send.mockClear();
    bridge.onMessage!(message('scene', 'scene.apply', { doc: scene }));
    const entities = { added: { x: 2, y: 3 } };
    bridge.onMessage!(message('design', 'design.apply', { rev: 1, doc: { entities }, patches: [] }));
    bridge.onMessage!(message('play', 'mode:play'));
    await vi.waitFor(() => expect(applyScene).toHaveBeenCalledOnce());
    expect(metrics.applyCalls).toBe(0);
    expect(bridge.send).not.toHaveBeenCalled();
    expect(setMode).not.toHaveBeenCalledWith('play');

    finish();
    await vi.waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'mode.changed', replyTo: 'play' })),
    );
    expect(bridge.send.mock.calls.map(([reply]) => reply)).toEqual([
      expect.objectContaining({ t: 'scene.applied', replyTo: 'scene', payload: { ok: true } }),
      expect.objectContaining({ t: 'design.applied', replyTo: 'design', payload: { rev: 1, result: 'live' } }),
      expect.objectContaining({ t: 'mode.changed', replyTo: 'play', payload: { mode: 'play', ok: true } }),
    ]);
    expect(runtime.instance.serialize().data.entities).toEqual(entities);
  } finally {
    runtime.dispose();
  }
});

it.each(['mode', 'scene'])('discards queued live edits when disposed during an asynchronous %s hook', async (hook) => {
  const { module: game, metrics } = createCounterGame();
  game.manifest = { ...game.manifest, capabilities: ['live-edit'] };
  let finish!: () => void;
  const hookPending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const setMode = vi.fn((mode: 'play' | 'edit') => (hook === 'mode' && mode === 'edit' ? hookPending : undefined));
  const applyScene = vi.fn(() => (hook === 'scene' ? hookPending : undefined));
  const mount = game.mount;
  game.mount = async (...args) => ({ ...(await mount(...args)), liveEdit: { setMode, applyScene } });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(
    message('hello', 'hello', { protocol: 1, capabilities: [], mode: 'play', build: 'draft', playerIndex: 0 }),
  );
  const runtime = await pending;
  bridge.onMessage!(message('edit', 'mode:edit'));
  bridge.onMessage!(message('scene', 'scene.apply', { doc: scene }));
  bridge.onMessage!(message('play', 'mode:play'));
  bridge.onMessage!(message('dispose', 'lifecycle.dispose'));
  expect(metrics.disposed).toBe(1);
  const modeAtDisposal = runtime.mode;
  bridge.send.mockClear();

  finish();
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(runtime.mode).toBe(modeAtDisposal);
  expect(setMode.mock.calls).toEqual([['edit']]);
  expect(applyScene).toHaveBeenCalledTimes(hook === 'scene' ? 1 : 0);
  expect(bridge.send).not.toHaveBeenCalled();
});

it.each(['play', 'edit'] as const)('discards input during a pending %s transition', async (target) => {
  const game = createCounterGame().module;
  game.manifest = { ...game.manifest, capabilities: ['live-edit'] };
  let finish!: () => void;
  const modeReady = new Promise<void>((resolve, reject) => {
    finish = target === 'play' ? resolve : () => reject(new Error('edit unavailable'));
  });
  const setMode = (mode: 'play' | 'edit') => (mode === target ? modeReady : undefined);
  const mount = game.mount;
  game.mount = async (...args) => ({ ...(await mount(...args)), liveEdit: { setMode, applyScene: vi.fn() } });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(
    message('hello', 'hello', { protocol: 1, capabilities: [], mode: 'play', build: 'draft', playerIndex: 0 }),
  );
  const runtime = await pending;
  try {
    const canvas = document.createElement('canvas');
    runtime.attachInput({
      canvas,
      mapping: { keyboard: { KeyG: 'go' }, touch: 'stick', gamepad: {}, pointerLock: false },
    });
    const tap = () => {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG' }));
      canvas.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyG' }));
    };

    bridge.onMessage!(message('edit', 'mode:edit'));
    if (target === 'play') bridge.onMessage!(message('play', 'mode:play'));
    tap();
    expect(runtime.clock.advance(17)).toBe(0);
    finish();
    await vi.waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({
          t: 'mode.changed',
          replyTo: target,
          payload: expect.objectContaining({ mode: target, ok: target === 'play' }),
        }),
      ),
    );

    runtime.clock.advance(17);
    expect(runtime.instance.serialize().data.counter).toBe(0);
    tap();
    runtime.clock.advance(17);
    expect(runtime.instance.serialize().data.counter).toBe(1);
  } finally {
    runtime.dispose();
  }
});

it.each(['resume', 'reject edit', 'disable lock'] as const)(
  'holds pointer lock during Edit and can %s',
  async (exit) => {
    const game = createCounterGame().module;
    game.manifest = { ...game.manifest, capabilities: ['live-edit'] };
    let rejectEdit!: (error: Error) => void;
    const editReady = new Promise<void>((_, reject) => {
      rejectEdit = reject;
    });
    const setMode = (mode: 'play' | 'edit') => (mode === 'edit' && exit === 'reject edit' ? editReady : undefined);
    const mount = game.mount;
    game.mount = async (...args) => ({ ...(await mount(...args)), liveEdit: { setMode, applyScene: vi.fn() } });
    const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(
      message('hello', 'hello', { protocol: 1, capabilities: [], mode: 'play', build: 'draft', playerIndex: 0 }),
    );
    const runtime = await pending;
    const canvas = document.createElement('canvas');
    let locked: Element | null = null;
    const requestLock = vi.fn(() => {
      locked = canvas;
    });
    const lockProperty = Object.getOwnPropertyDescriptor(document, 'pointerLockElement');
    const exitProperty = Object.getOwnPropertyDescriptor(document, 'exitPointerLock');
    Object.defineProperties(document, {
      pointerLockElement: { configurable: true, get: () => locked },
      exitPointerLock: { configurable: true, value: () => (locked = null) },
    });
    Object.defineProperty(canvas, 'requestPointerLock', { value: requestLock });

    try {
      const input = runtime.attachInput({
        canvas,
        mapping: { keyboard: {}, touch: 'stick', gamepad: {}, pointerLock: true },
      });
      const click = () => canvas.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }));
      click();
      expect(locked).toBe(canvas);

      bridge.onMessage!(message('edit', 'mode:edit'));
      expect(locked).toBeNull();
      click();
      expect(requestLock).toHaveBeenCalledOnce();

      // An already requested browser lock can arrive after Edit started.
      locked = canvas;
      document.dispatchEvent(new Event('pointerlockchange'));
      expect(locked).toBeNull();

      if (exit === 'reject edit') {
        rejectEdit(new Error('edit unavailable'));
        await vi.waitFor(() => expect(runtime.clock.paused).toBe(false));
      } else {
        if (exit === 'disable lock') input.setPointerLock(false);
        bridge.onMessage!(message('play', 'mode:play'));
      }

      click();
      expect(locked).toBe(exit === 'disable lock' ? null : canvas);
    } finally {
      runtime.dispose();
      if (lockProperty) Object.defineProperty(document, 'pointerLockElement', lockProperty);
      else Reflect.deleteProperty(document, 'pointerLockElement');
      if (exitProperty) Object.defineProperty(document, 'exitPointerLock', exitProperty);
      else Reflect.deleteProperty(document, 'exitPointerLock');
    }
  },
);

it('reports a rejected asynchronous scene hook as a failed acknowledgement', async () => {
  const game = createCounterGame().module;
  game.manifest = { ...game.manifest, capabilities: ['live-edit'] };
  const mount = game.mount;
  game.mount = async (...args) => ({
    ...(await mount(...args)),
    liveEdit: {
      setMode: vi.fn(),
      applyScene: async () => {
        throw new Error('failed');
      },
    },
  });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(
    message('hello', 'hello', { protocol: 1, capabilities: [], mode: 'play', build: 'draft', playerIndex: 0 }),
  );
  const runtime = await pending;
  bridge.onMessage!(message('edit', 'mode:edit'));
  bridge.onMessage!(message('scene-failure', 'scene.apply', { doc: scene }));
  await vi.waitFor(() =>
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'scene.applied',
        replyTo: 'scene-failure',
        payload: expect.objectContaining({ ok: false }),
      }),
    ),
  );
  runtime.dispose();
});
