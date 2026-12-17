import type { Envelope, HostToGame } from '@ogm/contracts';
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
let id = 0;
const message = <T extends HostToGame['t']>(t: T, payload: Extract<HostToGame, { t: T }>['payload']) =>
  ({ v: 1, id: `host-${++id}`, t, payload }) as Extract<HostToGame, { t: T }>;

beforeEach(() => {
  bridge.onMessage = undefined;
  bridge.send.mockReset();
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
