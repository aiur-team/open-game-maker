import { BRIDGE_MAX_BYTES, gameToHostSchema, hostToGameSchema, type Envelope, type HostToGame } from '@ogm/contracts';
import { beforeEach, expect, it, vi } from 'vitest';
import { boot } from './boot.js';
import { SeededRng } from './rng.js';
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
let id = 0;
const message = <T extends HostToGame['t']>(t: T, payload: Extract<HostToGame, { t: T }>['payload']) =>
  ({ v: 1, id: `host-${++id}`, t, payload }) as Extract<HostToGame, { t: T }>;

beforeEach(() => {
  bridge.onMessage = undefined;
  bridge.send.mockReset();
});

it('runs only declared actions in edit mode', async () => {
  const game = createCounterGame().module;
  const action = vi.fn();
  const mount = game.mount;
  game.manifest.editorPanels = [{ id: 'arena', controls: [], actions: [{ id: 'enemy.clear', label: 'Clear' }] }];
  game.mount = async (...args) => ({ ...(await mount(...args)), editorAction: action });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }));
  const runtime = await pending;
  bridge.onMessage!(message('editor.action', { id: 'enemy.clear' }));
  bridge.onMessage!(message('editor.action', { id: 'enemy.spawn' }));
  bridge.onMessage!(message('mode.set', { mode: 'play' }));
  bridge.onMessage!(message('editor.action', { id: 'enemy.clear' }));
  expect(action).toHaveBeenCalledExactlyOnceWith('enemy.clear');
  expect(bridge.send.mock.calls.filter(([env]) => env.t === 'error')).toHaveLength(2);
  runtime.dispose();
});

it.each(['play', 'edit'] as const)('rejects Reset without an arena session in %s mode', async (mode) => {
  const game = createCounterGame().module;
  const mount = game.mount;
  const arena = vi.fn();
  game.manifest.editorPanels = [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }];
  game.mount = async (...args) => ({ ...(await mount(...args)), editorArena: arena });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode, build: 'draft', playerIndex: 0 }));
  const runtime = await pending;
  try {
    bridge.onMessage!(message('input.frame', { playerIndex: 0, tick: 1, source: 'gamepad', actions: { go: true } }));
    const request = message('editor.arena', { phase: 'reset', layout: [], operationId: 'inactive-reset' });
    bridge.onMessage!(request);
    expect(arena).not.toHaveBeenCalled();
    expect(
      bridge.send.mock.calls.map(([envelope]) => envelope).filter((envelope) => envelope.replyTo === request.id),
    ).toEqual([
      expect.objectContaining({
        t: 'error',
        payload: expect.objectContaining({ code: 'editor_arena_reset_failed', operationId: 'inactive-reset' }),
      }),
    ]);

    runtime.hooks.advanceTime(17);
    expect(runtime.hooks.probes()).toMatchObject({ counter: 1 });
    bridge.onMessage!(message('input.frame', { playerIndex: 0, tick: 2, source: 'gamepad', actions: { go: true } }));
    runtime.hooks.advanceTime(17);
    expect(runtime.hooks.probes()).toMatchObject({ counter: 2 });
    bridge.onMessage!(message('lifecycle.pause', {}));
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'save.write',
        payload: expect.objectContaining({ data: expect.objectContaining({ counter: 2 }) }),
      }),
    );
  } finally {
    runtime.dispose();
  }
});

it('routes an arena layout and gates host input during editing and reset', async () => {
  const game = createCounterGame().module;
  const arena = vi.fn();
  const input = vi.fn();
  const mount = game.mount;
  game.manifest.editorPanels = [
    { id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime', data: { hp: 7 } }] } },
  ];
  game.mount = async (...args) => {
    args[0].input.on('go', input);
    return { ...(await mount(...args)), editorArena: arena };
  };
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }));
  const runtime = await pending;
  const accepts = vi.spyOn(runtime as import('./runtime.js').RuntimeImpl<unknown, unknown>, 'acceptHostFrame');
  const layout = [{ id: 'one', enemy: 'slime', position: [4, 0, -3] as [number, number, number], data: { hp: 7 } }];
  bridge.onMessage!(message('editor.arena', { phase: 'edit', layout }));
  for (const source of ['keyboard', 'touch', 'gamepad'] as const)
    bridge.onMessage!(message('input.frame', { playerIndex: 0, tick: 0, source, actions: { go: true } }));
  expect(accepts).not.toHaveBeenCalled();
  bridge.onMessage!(message('editor.arena', { phase: 'play', layout }));
  bridge.onMessage!(message('mode.set', { mode: 'play' }));
  for (const source of ['keyboard', 'touch', 'gamepad'] as const)
    bridge.onMessage!(message('input.frame', { playerIndex: 0, tick: 1, source, actions: { go: true } }));
  expect(accepts).toHaveBeenCalledTimes(3);
  (runtime as import('./runtime.js').RuntimeImpl<unknown, unknown>).advance(100);
  expect(input).toHaveBeenLastCalledWith(true);
  const reset = message('editor.arena', { phase: 'reset', layout, operationId: 'active-reset' });
  bridge.onMessage!(reset);
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({
      t: 'editor.arenaApplied',
      replyTo: reset.id,
      payload: { phase: 'reset', operationId: 'active-reset' },
    }),
  );
  bridge.onMessage!(message('mode.set', { mode: 'edit' }));
  expect(input).toHaveBeenLastCalledWith(false);
  bridge.onMessage!(message('input.frame', { playerIndex: 0, tick: 2, source: 'gamepad', actions: { go: true } }));
  expect(accepts).toHaveBeenCalledTimes(3);
  expect(arena.mock.calls.map(([update]) => update)).toEqual([
    { phase: 'edit', layout },
    { phase: 'play', layout },
    { phase: 'reset', layout },
  ]);
  bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: [{ ...layout[0]!, enemy: 'unknown' }] }));
  expect(arena).toHaveBeenCalledTimes(3);
  runtime.dispose();
});

it.each([false, true])('clears fixed-step gameplay input on arena reset (input merger: %s)', async (attachInput) => {
  const game = createCounterGame().module;
  const mount = game.mount;
  game.manifest.editorPanels = [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }];
  game.mount = async (...args) => ({ ...(await mount(...args)), editorArena: vi.fn() });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }));
  const runtime = await pending;
  if (attachInput) runtime.attachInput({ mapping: { keyboard: {}, touch: 'stick', gamepad: {}, pointerLock: false } });
  const moving = new Map<number, boolean>();
  const activePlayers: number[] = [];
  runtime.onStep((_dt, frames) => {
    for (const frame of frames) {
      if (typeof frame.actions.go !== 'boolean') continue;
      moving.set(frame.playerIndex, frame.actions.go);
      if (frame.actions.go) activePlayers.push(frame.playerIndex);
    }
  });

  bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: [] }));
  bridge.onMessage!(message('editor.arena', { phase: 'play', layout: [] }));
  bridge.onMessage!(message('mode.set', { mode: 'play' }));
  bridge.onMessage!(message('input.frame', { playerIndex: 0, tick: 1, source: 'gamepad', actions: { go: true } }));
  bridge.onMessage!(message('input.frame', { playerIndex: 1, tick: 1, source: 'gamepad', actions: { go: true } }));
  runtime.hooks.advanceTime(17);
  expect(moving).toEqual(
    new Map([
      [0, true],
      [1, true],
    ]),
  );
  activePlayers.length = 0;
  bridge.onMessage!(message('input.frame', { playerIndex: 1, tick: 2, source: 'gamepad', actions: { go: true } }));
  bridge.onMessage!(message('mode.set', { mode: 'edit' }));
  bridge.onMessage!(
    message('input.frame', { playerIndex: 1, tick: 2, source: 'gamepad', cancelPending: true, actions: { go: false } }),
  );
  bridge.onMessage!(message('editor.arena', { phase: 'reset', layout: [] }));
  runtime.hooks.advanceTime(17);
  expect(moving).toEqual(
    new Map([
      [0, false],
      [1, false],
    ]),
  );
  expect(activePlayers).toEqual([]);
  bridge.onMessage!(message('input.frame', { playerIndex: 1, tick: 3, source: 'gamepad', actions: { go: true } }));
  runtime.hooks.advanceTime(17);
  expect(activePlayers).toEqual([]);
  bridge.onMessage!(message('input.frame', { playerIndex: 1, tick: 4, source: 'network', actions: { go: true } }));
  runtime.hooks.advanceTime(17);
  expect(moving).toEqual(
    new Map([
      [0, false],
      [1, true],
    ]),
  );
  runtime.dispose();
});

it('keeps transient arena state out of saved games and the last safe snapshot', async () => {
  const game = createCounterGame().module;
  const mount = game.mount;
  let value = 0;
  let safe = true;
  game.manifest.saves = true;
  game.manifest.editorPanels = [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }];
  game.mount = async (...args) => ({
    ...(await mount(...args)),
    serialize: () => ({ saveSchemaVersion: 1, data: { counter: value, entities: {}, players: [] } }),
    restore: (save) => {
      value = save.data.counter;
    },
    canSaveNow: () => safe,
    editorArena: ({ phase }) => {
      if (phase === 'play') value = 99;
    },
  });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }));
  const runtime = await pending;

  bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: [] }));
  bridge.onMessage!(message('editor.arena', { phase: 'play', layout: [] }));
  bridge.onMessage!(message('mode.set', { mode: 'play' }));
  runtime.hooks.advanceTime(17);
  bridge.send.mockClear();
  bridge.onMessage!(message('lifecycle.pause', {}));
  const suspend = message('lifecycle.suspend', {});
  bridge.onMessage!(suspend);
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({ t: 'lifecycle.suspend.ack', replyTo: suspend.id }),
  );
  expect(bridge.send.mock.calls.filter(([envelope]) => envelope.t === 'save.write')).toHaveLength(0);
  const duringArena = message('save.capture', {});
  bridge.onMessage!(duringArena);
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({
      t: 'error',
      replyTo: duringArena.id,
      payload: expect.objectContaining({ code: 'save_unavailable' }),
    }),
  );
  const restore = message('save.restore', { saveSchemaVersion: 1, data: { counter: 42 } });
  bridge.onMessage!(restore);
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({
      t: 'error',
      replyTo: restore.id,
      payload: expect.objectContaining({ code: 'save_unsupported' }),
    }),
  );
  expect(value).toBe(99);
  bridge.onMessage!(message('lifecycle.resume', {}));

  bridge.onMessage!(message('mode.set', { mode: 'edit' }));
  bridge.onMessage!(message('editor.arena', { phase: 'reset', layout: [] }));
  bridge.onMessage!(message('editor.arena', { phase: 'close', layout: [] }));
  expect(value).toBe(0);
  const afterArena = message('save.capture', {});
  bridge.onMessage!(afterArena);
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({
      t: 'save.captured',
      replyTo: afterArena.id,
      payload: expect.objectContaining({
        save: expect.objectContaining({ data: expect.objectContaining({ counter: 0 }) }),
      }),
    }),
  );
  bridge.onMessage!(message('mode.set', { mode: 'play' }));
  safe = false;
  runtime.hooks.advanceTime(17);
  bridge.onMessage!(message('lifecycle.pause', {}));
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({
      t: 'save.write',
      payload: expect.objectContaining({ data: expect.objectContaining({ counter: 0 }) }),
    }),
  );
  const restoreAfterArena = message('save.restore', restore.payload);
  bridge.onMessage!(restoreAfterArena);
  expect(value).toBe(42);
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({ t: 'save.restored', replyTo: restoreAfterArena.id }),
  );
  runtime.dispose();
});

it.each(['capture', 'restore'] as const)('keeps arena entry separate from a pending native save %s', async (kind) => {
  const game = createCounterGame().module;
  const mount = game.mount;
  const editorArena = vi.fn();
  let complete!: () => void;
  const waitForSave = () => new Promise<void>((resolve) => (complete = resolve));
  game.manifest.editorPanels = [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }];
  game.mount = async (...args) => ({ ...(await mount(...args)), editorArena });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }));
  const runtime = await pending;
  try {
    const save = runtime.instance.serialize();
    if (kind === 'capture') {
      runtime.instance.serializeAsync = async () => {
        await waitForSave();
        return save;
      };
    } else runtime.instance.restoreAsync = waitForSave;
    const saveRequest = kind === 'capture' ? message('save.capture', {}) : message('save.restore', save);
    bridge.onMessage!(saveRequest);
    await vi.waitFor(() => expect(complete).toBeTypeOf('function'));

    const entry = message('editor.arena', { phase: 'edit', layout: [], operationId: 'while-saving' });
    bridge.onMessage!(entry);
    expect(editorArena).not.toHaveBeenCalled();
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'error',
        replyTo: entry.id,
        payload: expect.objectContaining({ code: 'editor_arena_edit_failed', operationId: 'while-saving' }),
      }),
    );

    complete();
    await vi.waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({ t: kind === 'capture' ? 'save.captured' : 'save.restored', replyTo: saveRequest.id }),
      ),
    );
    bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: [] }));
    expect(editorArena).toHaveBeenCalledExactlyOnceWith({ phase: 'edit', layout: [] });
  } finally {
    runtime.dispose();
  }
});

it('restores saving after a failed arena reset if closing restores the original game state', async () => {
  const game = createCounterGame().module;
  const mount = game.mount;
  game.manifest.editorPanels = [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }];
  game.mount = async (...args) => ({
    ...(await mount(...args)),
    editorArena: ({ phase }) => {
      if (phase === 'reset') throw new Error('reset failed');
    },
  });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }));
  const runtime = await pending;
  bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: [] }));
  bridge.onMessage!(message('editor.arena', { phase: 'play', layout: [] }));
  bridge.onMessage!(message('mode.set', { mode: 'edit' }));
  bridge.onMessage!(message('editor.arena', { phase: 'reset', layout: [] }));
  bridge.onMessage!(message('editor.arena', { phase: 'close', layout: [] }));
  bridge.onMessage!(message('mode.set', { mode: 'play' }));
  runtime.hooks.advanceTime(17);
  bridge.send.mockClear();
  bridge.onMessage!(message('lifecycle.pause', {}));
  expect(bridge.send.mock.calls.filter(([envelope]) => envelope.t === 'save.write')).toHaveLength(1);
  runtime.dispose();
});

it.each(['close', 'room attachment'] as const)(
  'uses the last accepted layout to roll back Arena on %s',
  async (exit) => {
    const game = createCounterGame().module;
    const mount = game.mount;
    const accepted = [{ id: 'one', enemy: 'slime', position: [4, 0, -3] as [number, number, number] }];
    const rejected = [...accepted, { id: 'two', enemy: 'slime', position: [20, 0, 0] as [number, number, number] }];
    const arena = vi.fn(({ layout }: Extract<HostToGame, { t: 'editor.arena' }>['payload']) => {
      if (layout.some(({ position }) => position[0] > 10)) throw new Error('outside the arena');
    });
    game.manifest.editorPanels = [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }];
    game.mount = async (...args) => ({ ...(await mount(...args)), editorArena: arena });
    const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(
      message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }),
    );
    const runtime = await pending;
    try {
      bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: accepted }));
      bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: rejected, operationId: 'rejected-edit' }));
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({
          t: 'error',
          payload: expect.objectContaining({ code: 'editor_arena_edit_failed', operationId: 'rejected-edit' }),
        }),
      );

      if (exit === 'close')
        bridge.onMessage!(message('editor.arena', { phase: 'close', layout: rejected, operationId: 'close' }));
      else bridge.onMessage!(message('net.role', { role: 'host' }));

      expect(arena).toHaveBeenLastCalledWith({ phase: 'close', layout: accepted });
      if (exit === 'close')
        expect(bridge.send).toHaveBeenCalledWith(
          expect.objectContaining({ t: 'editor.arenaApplied', payload: { phase: 'close', operationId: 'close' } }),
        );
      else
        expect(bridge.send).toHaveBeenCalledWith(
          expect.objectContaining({ t: 'editor.arenaInterrupted', payload: { recovered: true } }),
        );
      bridge.onMessage!(message('save.capture', {}));
      expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'save.captured' }));
    } finally {
      runtime.dispose();
    }
  },
);

it('rejects arena entry when the current game state cannot be safely captured', async () => {
  const game = createCounterGame().module;
  const mount = game.mount;
  const arena = vi.fn();
  game.manifest.editorPanels = [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }];
  game.mount = async (...args) => ({ ...(await mount(...args)), canSaveNow: () => false, editorArena: arena });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }));
  const runtime = await pending;
  const accepts = vi.spyOn(runtime as import('./runtime.js').RuntimeImpl<unknown, unknown>, 'acceptHostFrame');
  bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: [], operationId: 'unsafe' }));
  expect(arena).not.toHaveBeenCalled();
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({
      t: 'error',
      payload: expect.objectContaining({ code: 'editor_arena_edit_failed', operationId: 'unsafe' }),
    }),
  );
  bridge.onMessage!(message('net.role', { role: 'host' }));
  bridge.onMessage!(message('input.frame', { playerIndex: 0, tick: 1, source: 'gamepad', actions: { go: true } }));
  expect(accepts).toHaveBeenCalled();
  bridge.onMessage!(message('net.room.detached', {}));
  bridge.onMessage!(message('editor.arena', { phase: 'close', layout: [], operationId: 'close-after-unsafe' }));
  expect(arena).not.toHaveBeenCalled();
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({
      t: 'editor.arenaApplied',
      payload: { phase: 'close', operationId: 'close-after-unsafe' },
    }),
  );
  runtime.dispose();
});

it('preserves design changes made during an arena session when the snapshot is restored', async () => {
  const game = createCounterGame().module;
  const mount = game.mount;
  game.manifest.editorPanels = [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }];
  game.mount = async (...args) => ({ ...(await mount(...args)), editorArena: vi.fn() });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }));
  const runtime = await pending;
  bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: [] }));
  bridge.onMessage!(
    message('design.apply', { rev: 1, doc: { speed: 2, entities: { tree: { x: 1, y: 2 } } }, patches: [] }),
  );
  bridge.onMessage!(message('editor.arena', { phase: 'close', layout: [] }));
  expect(runtime.instance.serialize().data.entities).toEqual({ tree: { x: 1, y: 2 } });
  runtime.dispose();
});

it('acknowledges successful reset and close operations', async () => {
  const game = createCounterGame().module;
  const mount = game.mount;
  game.manifest.editorPanels = [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }];
  game.mount = async (...args) => ({ ...(await mount(...args)), editorArena: vi.fn() });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }));
  const runtime = await pending;
  bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: [] }));
  bridge.onMessage!(message('editor.arena', { phase: 'reset', layout: [], operationId: 'reset-1' }));
  bridge.onMessage!(message('editor.arena', { phase: 'close', layout: [], operationId: 'close-1' }));
  for (const [phase, operationId] of [
    ['reset', 'reset-1'],
    ['close', 'close-1'],
  ]) {
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'editor.arenaApplied', payload: { phase, operationId } }),
    );
  }
  runtime.dispose();
});

it('restores the clock and random stream and invalidates rewind history after arena play', async () => {
  const game = createCounterGame().module;
  const mount = game.mount;
  game.manifest.editorPanels = [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }];
  game.mount = async (...args) => ({ ...(await mount(...args)), editorArena: vi.fn() });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }));
  const runtime = await pending;
  runtime.rng.setSeed(42);
  const expected = new SeededRng(42).next();
  runtime.hooks.advanceTime(1105);
  const openingTick = runtime.clock.tick;
  bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: [] }));
  runtime.rng.next();
  runtime.hooks.advanceTime(100);
  bridge.onMessage!(message('editor.arena', { phase: 'close', layout: [] }));
  expect(runtime.clock.tick).toBe(openingTick);
  expect(runtime.rng.next()).toBe(expected);
  expect(() => runtime.hooks.renderAt(0)).toThrow('predates retained rewind history');
  runtime.hooks.advanceTime(12);
  expect(runtime.clock.tick).toBe(openingTick + 1);
  runtime.dispose();
});

it('closes an arena before a room attaches and refuses new arena sessions until it detaches', async () => {
  const game = createCounterGame().module;
  const mount = game.mount;
  const arena = vi.fn();
  game.manifest.editorPanels = [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }];
  game.mount = async (...args) => ({ ...(await mount(...args)), editorArena: arena });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }));
  const runtime = await pending;
  const accepts = vi.spyOn(runtime as import('./runtime.js').RuntimeImpl<unknown, unknown>, 'acceptHostFrame');
  bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: [] }));
  bridge.onMessage!(message('net.role', { role: 'host' }));
  bridge.onMessage!(
    message('net.players', {
      local: 0,
      players: [
        { playerIndex: 0, name: 'Host', connected: true },
        { playerIndex: 1, name: 'Guest', connected: true },
      ],
    }),
  );
  expect(arena.mock.calls.map(([update]) => update.phase)).toEqual(['edit', 'close']);
  expect(runtime.instance.serialize().data.players).toEqual([{ playerIndex: 1, playerId: 'p1' }]);
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({ t: 'editor.arenaInterrupted', payload: { recovered: true } }),
  );
  bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: [], operationId: 'in-room' }));
  expect(arena).toHaveBeenCalledTimes(2);
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({ t: 'error', payload: expect.objectContaining({ operationId: 'in-room' }) }),
  );
  bridge.onMessage!(message('input.frame', { playerIndex: 0, tick: 1, source: 'keyboard', actions: { go: true } }));
  expect(accepts).toHaveBeenCalled();
  bridge.onMessage!(message('net.room.detached', {}));
  bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: [] }));
  expect(arena).toHaveBeenCalledTimes(3);
  runtime.dispose();
});

it('defers room membership until a failed arena rollback can be retried', async () => {
  const game = createCounterGame().module;
  const mount = game.mount;
  let fail = true;
  game.manifest.editorPanels = [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }];
  game.mount = async (...args) => ({
    ...(await mount(...args)),
    editorArena: ({ phase }) => {
      if (phase === 'close' && fail) throw new Error('close failed');
    },
  });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }));
  const runtime = await pending;
  const received = vi.fn();
  runtime.onNet(received);
  bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: [] }));
  bridge.onMessage!(message('net.role', { role: 'host' }));
  bridge.onMessage!(
    message('net.players', {
      local: 0,
      players: [
        { playerIndex: 0, name: 'Host', connected: true },
        { playerIndex: 1, name: 'Guest', connected: true },
      ],
    }),
  );
  bridge.onMessage!(message('net.start.cancel', { epoch: 'epoch-1', reason: 'not-ready' }));
  bridge.onMessage!(message('net.event', { seq: 0, data: 'e30=' }));
  expect(runtime.instance.serialize().data.players).toEqual([]);
  expect(received).not.toHaveBeenCalled();
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({ t: 'editor.arenaInterrupted', payload: { recovered: false } }),
  );
  fail = false;
  bridge.onMessage!(message('editor.arena', { phase: 'close', layout: [], operationId: 'retry' }));
  expect(runtime.instance.serialize().data.players).toEqual([{ playerIndex: 1, playerId: 'p1' }]);
  expect(received.mock.calls.map(([type]) => type)).toEqual([
    'net.role',
    'net.players',
    'net.start.cancel',
    'net.event',
  ]);
  runtime.dispose();
});

it('clears queued local controller input when a room interrupts arena play', async () => {
  const game = createCounterGame().module;
  const mount = game.mount;
  game.manifest.editorPanels = [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }];
  game.mount = async (...args) => ({ ...(await mount(...args)), editorArena: vi.fn() });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }));
  const runtime = await pending;
  const steps = vi.fn();
  runtime.onStep(steps);

  bridge.onMessage!(message('editor.arena', { phase: 'play', layout: [] }));
  bridge.onMessage!(message('input.frame', { playerIndex: 1, tick: 0, source: 'gamepad', actions: { go: true } }));
  bridge.onMessage!(message('net.role', { role: 'host' }));
  runtime.hooks.advanceTime(17);

  expect(steps).toHaveBeenCalledWith(
    expect.any(Number),
    expect.arrayContaining([expect.objectContaining({ playerIndex: 1, actions: { go: false } })]),
  );
  runtime.dispose();
});

it('discards a deferred room that detaches before arena rollback', async () => {
  const game = createCounterGame().module;
  const mount = game.mount;
  let fail = true;
  game.manifest = {
    ...game.manifest,
    net: { authority: 'per-seat', maxSeats: 2 },
    editorPanels: [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }],
  };
  game.mount = async (...args) => {
    const instance = await mount(...args);
    return {
      ...instance,
      net: { ...instance.net, capture: instance.net.snapshot, restore: instance.net.applySnapshot, digest: () => [] },
      editorArena: ({ phase }) => {
        if (phase === 'close' && fail) throw new Error('close failed');
      },
    };
  };
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }));
  const runtime = await pending;
  runtime.hooks.advanceTime(17);
  expect(runtime.clock.tick).toBe(1);
  const received = vi.fn();
  runtime.onNet(received);

  bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: [] }));
  const roomFailed = vi.fn();
  const roomRequest = runtime.net.createRoom(2).catch(roomFailed);
  expect(bridge.send).toHaveBeenLastCalledWith(
    expect.objectContaining({ t: 'net.room.create', payload: { requestId: 'room-1', maxPlayers: 2 } }),
  );
  bridge.onMessage!(message('net.role', { role: 'host' }));
  bridge.onMessage!(message('net.room.result', { requestId: 'room-1', ok: true, invite: '/join/token' }));
  bridge.onMessage!(message('net.room.detached', {}));
  expect(runtime.clock.tick).toBe(1);
  expect(runtime.clock.paused).toBe(true);
  expect(received.mock.calls.map(([type]) => type)).toEqual(['net.room.result']);
  await roomRequest;
  expect(roomFailed).toHaveBeenCalledWith(new Error('Room disconnected before arena recovery'));
  received.mockClear();

  fail = false;
  bridge.onMessage!(message('editor.arena', { phase: 'close', layout: [], operationId: 'retry' }));
  expect(received).not.toHaveBeenCalled();
  bridge.onMessage!(message('net.role', { role: 'host' }));
  bridge.onMessage!(message('net.room.detached', {}));
  expect(received.mock.calls.map(([type]) => type)).toEqual(['net.role', 'net.room.detached']);
  runtime.dispose();
});

it.each([false, true])('keeps play and saves on hold during failed rollback (game paused: %s)', async (gamePaused) => {
  const game = createCounterGame().module;
  const mount = game.mount;
  let failRestore = true;
  const close = vi.fn();
  const edit = vi.fn();
  game.manifest.editorPanels = [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }];
  game.mount = async (...args) => {
    const instance = await mount(...args);
    return {
      ...instance,
      editorArena: ({ phase }) => {
        if (phase === 'edit') edit();
        if (phase === 'close') {
          close();
          if (close.mock.calls.length > 1) throw new Error('already cleaned up');
        }
      },
      restore: (save) => {
        if (failRestore) throw new Error('restore failed');
        instance.restore(save);
      },
    };
  };
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }));
  const runtime = await pending;
  const step = vi.fn();
  runtime.onStep(step);
  bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: [] }));
  if (gamePaused) runtime.clock.pause();
  bridge.onMessage!(message('editor.arena', { phase: 'close', layout: [], operationId: 'failed-close' }));
  runtime.hooks.advanceTime(17);
  expect(step).not.toHaveBeenCalled();
  bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: [], operationId: 'blocked-edit' }));
  expect(edit).toHaveBeenCalledTimes(1);
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({ t: 'error', payload: expect.objectContaining({ code: 'editor_arena_close_failed' }) }),
  );
  bridge.send.mockClear();
  bridge.onMessage!(message('lifecycle.pause', {}));
  expect(bridge.send.mock.calls.filter(([envelope]) => envelope.t === 'save.write')).toHaveLength(0);
  bridge.onMessage!(message('lifecycle.resume', {}));
  runtime.hooks.advanceTime(17);
  expect(step).not.toHaveBeenCalled();
  failRestore = false;
  bridge.onMessage!(message('editor.arena', { phase: 'close', layout: [] }));
  expect(close).toHaveBeenCalledTimes(1);
  expect(runtime.clock.paused).toBe(gamePaused);
  if (gamePaused) runtime.clock.resume();
  runtime.hooks.advanceTime(17);
  expect(step).toHaveBeenCalledTimes(1);
  bridge.onMessage!(message('lifecycle.pause', {}));
  expect(bridge.send.mock.calls.filter(([envelope]) => envelope.t === 'save.write')).toHaveLength(1);
  runtime.dispose();
});

it('focuses the attached game canvas for keyboard input when arena play starts', async () => {
  const game = createCounterGame().module;
  const input = vi.fn();
  const mount = game.mount;
  game.manifest.editorPanels = [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }];
  game.mount = async (...args) => {
    args[0].input.on('go', input);
    return { ...(await mount(...args)), editorArena: vi.fn() };
  };
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }));
  const runtime = await pending;
  const canvas = document.createElement('canvas');
  const editorButton = document.createElement('button');
  document.body.append(canvas, editorButton);
  try {
    runtime.attachInput({
      canvas,
      mapping: { keyboard: { KeyG: 'go' }, touch: 'stick', gamepad: {}, pointerLock: false },
    });
    editorButton.focus();
    bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: [] }));
    bridge.onMessage!(message('editor.arena', { phase: 'play', layout: [] }));
    expect(document.activeElement).toBe(canvas);
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG', bubbles: true }));
    runtime.hooks.advanceTime(17);
    expect(input).toHaveBeenLastCalledWith(true);
  } finally {
    runtime.dispose();
    canvas.remove();
    editorButton.remove();
  }
});

it.each(['edit', 'play', 'reset', 'close'] as const)(
  'reports a failed arena %s hook and leaves the correct input hold',
  async (phase) => {
    const game = createCounterGame().module;
    const mount = game.mount;
    const arena = vi.fn((update: { phase: string; layout: unknown[] }) => {
      if (update.phase === phase) throw new Error('arena rejected');
    });
    game.manifest.editorPanels = [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }];
    game.mount = async (...args) => ({
      ...(await mount(...args)),
      editorArena: arena,
    });
    const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(
      message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }),
    );
    const runtime = await pending;
    const accepts = vi.spyOn(runtime as import('./runtime.js').RuntimeImpl<unknown, unknown>, 'acceptHostFrame');
    if (phase !== 'edit') bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: [] }));
    if (phase === 'reset') {
      bridge.onMessage!(message('editor.arena', { phase: 'play', layout: [] }));
      bridge.onMessage!(message('mode.set', { mode: 'play' }));
    }
    const request = message('editor.arena', { phase, layout: [], operationId: 'arena-123' });
    bridge.onMessage!(request);
    expect(arena).toHaveBeenLastCalledWith({ phase, layout: [] });
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'error',
        replyTo: request.id,
        payload: { code: `editor_arena_${phase}_failed`, message: 'Error: arena rejected', operationId: 'arena-123' },
      }),
    );
    bridge.onMessage!(message('input.frame', { playerIndex: 0, tick: 0, source: 'gamepad', actions: { go: true } }));
    expect(accepts).not.toHaveBeenCalled();
    runtime.dispose();
  },
);

it('bounds arena request identifiers while leaving generic error extensions compatible', () => {
  const outbound = message('editor.arena', { phase: 'play', layout: [] });
  const inbound = {
    v: 1,
    id: 'sdk-1',
    t: 'error',
    payload: { code: 'editor_arena_play_failed', message: 'failed' },
  };
  for (const operationId of [undefined, 'arena-1', 'a'.repeat(64)]) {
    expect(hostToGameSchema.safeParse({ ...outbound, payload: { ...outbound.payload, operationId } }).success).toBe(
      true,
    );
    expect(gameToHostSchema.safeParse({ ...inbound, payload: { ...inbound.payload, operationId } }).success).toBe(true);
  }
  for (const operationId of ['', 'a'.repeat(65), 42]) {
    expect(hostToGameSchema.safeParse({ ...outbound, payload: { ...outbound.payload, operationId } }).success).toBe(
      false,
    );
    expect(gameToHostSchema.safeParse({ ...inbound, payload: { ...inbound.payload, operationId } }).success).toBe(true);
  }
});

it('keeps non-hook failures distinct from recoverable arena hook errors', async () => {
  const game = createCounterGame().module;
  const mount = game.mount;
  game.manifest.editorPanels = [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }];
  game.mount = async (...args) => ({ ...(await mount(...args)), editorArena: vi.fn() });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }));
  const runtime = await pending;
  bridge.onMessage!(message('editor.arena', { phase: 'edit', layout: [] }));
  vi.spyOn(runtime as import('./runtime.js').RuntimeImpl<unknown, unknown>, 'focusLocalInput').mockImplementation(
    () => {
      throw new Error('focus failed');
    },
  );
  bridge.onMessage!(message('editor.arena', { phase: 'play', layout: [], operationId: 'arena-123' }));
  expect(bridge.send).toHaveBeenCalledWith(
    expect.objectContaining({ t: 'error', payload: { code: 'editor_action_failed', message: 'Error: focus failed' } }),
  );
  runtime.dispose();
});

it.each(['missing hook', 'unknown enemy', 'wrong mode'] as const)(
  'holds gameplay input after an arena failure for %s and releases it on close',
  async (reason) => {
    const game = createCounterGame().module;
    const mount = game.mount;
    const input = vi.fn();
    game.manifest.editorPanels = [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }];
    game.mount = async (...args) => {
      args[0].input.on('go', input);
      return { ...(await mount(...args)), ...(reason === 'missing hook' ? {} : { editorArena: vi.fn() }) };
    };
    const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!(
      message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }),
    );
    const runtime = await pending;
    if (reason === 'wrong mode') bridge.onMessage!(message('mode.set', { mode: 'play' }));
    bridge.onMessage!(message('input.frame', { playerIndex: 0, tick: 0, source: 'gamepad', actions: { go: true } }));
    (runtime as import('./runtime.js').RuntimeImpl<unknown, unknown>).advance(100);
    expect(input).toHaveBeenLastCalledWith(true);
    const accepts = vi.spyOn(runtime as import('./runtime.js').RuntimeImpl<unknown, unknown>, 'acceptHostFrame');
    const layout =
      reason === 'unknown enemy'
        ? [{ id: 'one', enemy: 'unknown', position: [0, 0, 0] as [number, number, number] }]
        : [];
    const request = message('editor.arena', { phase: 'play', layout, operationId: 'arena-5' });
    bridge.onMessage!(request);
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'error',
        replyTo: request.id,
        payload: { code: 'editor_arena_play_failed', message: 'arena is unavailable', operationId: 'arena-5' },
      }),
    );
    expect(input).toHaveBeenLastCalledWith(false);
    bridge.onMessage!(message('input.frame', { playerIndex: 0, tick: 0, source: 'gamepad', actions: { go: true } }));
    expect(accepts).not.toHaveBeenCalled();
    bridge.onMessage!(message('editor.arena', { phase: 'close', layout, operationId: 'close-rejected-arena' }));
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'editor.arenaApplied',
        payload: { phase: 'close', operationId: 'close-rejected-arena' },
      }),
    );
    bridge.onMessage!(message('input.frame', { playerIndex: 0, tick: 0, source: 'gamepad', actions: { go: true } }));
    expect(accepts).toHaveBeenCalledOnce();
    runtime.dispose();
  },
);

it('bounds a thrown arena error before sending it over the bridge', async () => {
  const game = createCounterGame().module;
  const mount = game.mount;
  game.manifest.editorPanels = [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }];
  game.mount = async (...args) => ({
    ...(await mount(...args)),
    editorArena: () => {
      throw new Error('x'.repeat(BRIDGE_MAX_BYTES));
    },
  });
  bridge.send.mockImplementation((envelope) => {
    if (JSON.stringify(envelope).length > BRIDGE_MAX_BYTES) throw new Error('bridge too large');
  });
  const pending = boot(game, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  bridge.onMessage!(message('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 }));
  const runtime = await pending;
  const request = message('editor.arena', { phase: 'edit', layout: [], operationId: 'arena-5' });
  expect(() => bridge.onMessage!(request)).not.toThrow();
  expect(bridge.send).toHaveBeenLastCalledWith(
    expect.objectContaining({
      t: 'error',
      payload: expect.objectContaining({ code: 'editor_arena_edit_failed', message: expect.any(String) }),
    }),
  );
  expect(bridge.send.mock.lastCall![0].payload.message.length).toBeLessThanOrEqual(1024);
  runtime.dispose();
});
