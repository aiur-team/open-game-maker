import { gameToHostSchema, type NetServerMessage, type RoomState } from '@ogm/contracts';
import { describe, expect, it, vi } from 'vitest';

import { attachBridgeForwarding } from './bridge-forwarding';
import { createRoomStore } from './room-store';

it('passes a game’s request to end its match on to the room', () => {
  const client = { send: vi.fn(), subscribe: () => () => undefined, subscribeNet: () => () => undefined };
  const forwarding = attachBridgeForwarding({ bridge: { send: vi.fn() }, client, store: createRoomStore() });
  const message = { v: 1 as const, id: 'game-1', t: 'net.end.request', payload: { epoch: 'epoch-1' } };
  expect(gameToHostSchema.safeParse(message).success).toBe(true);

  forwarding.handleGameMessage(message);
  forwarding.handleGameMessage({ ...message, payload: {} });

  expect(client.send.mock.calls).toEqual([[{ t: 'net.end.request', epoch: 'epoch-1' }]]);
});

it('passes the timing seats tell each other on in both directions', () => {
  const heard: ((message: NetServerMessage) => void)[] = [];
  const client = {
    send: vi.fn(),
    subscribe: () => () => undefined,
    subscribeNet: (listener: (message: NetServerMessage) => void) => {
      heard.push(listener);
      return () => undefined;
    },
  };
  const bridge = { send: vi.fn() };
  const forwarding = attachBridgeForwarding({ bridge, client, store: createRoomStore() });
  const payload = { epoch: 'epoch-1', seat: 1, delay: 6, lag: 2, needs: [{ seat: 0, ticks: 5 }] };

  forwarding.handleGameMessage({ v: 1, id: 'game-2', t: 'net.timing', payload });
  heard[0]!({ t: 'net.timing', ...payload });

  expect(client.send.mock.calls).toEqual([[{ t: 'net.timing', ...payload }]]);
  expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'net.timing', payload }));
});

describe('a page that comes back to its room', () => {
  const room: RoomState = {
    protocol: 2,
    pin: { gameId: 'game', branchId: 'main', buildId: 'build' },
    ownerId: 'host',
    editorSessionId: 'host-session',
    phase: 'playing',
    phaseAt: 1,
    playRev: 0,
    lastRev: 0,
    maxPlayers: 4,
    members: {},
    presence: { selection: [], privateMode: false },
  };
  const seat = { userId: 'guest', name: 'Guest', team: 0, connected: true, ready: true, forfeited: false };
  const start: NetServerMessage = {
    t: 'net.start',
    epoch: 'epoch-1',
    mode: 'per-seat',
    seed: 1,
    startAt: 1_000,
    primarySeat: 0,
    seats: [{ ...seat, seat: 1, spectator: false }],
  };
  /** The guest was in seat 1 when the match started, and comes back to seat 2. */
  const messagesOnReturn = (runningNow: string) => {
    let play: (message: NetServerMessage) => void = () => undefined;
    const client = {
      send: vi.fn(),
      subscribe: () => () => undefined,
      subscribeNet: (listener: typeof play) => {
        play = listener;
        return () => undefined;
      },
    };
    const bridge = { send: vi.fn() };
    const store = createRoomStore();
    attachBridgeForwarding({ bridge, client, store });
    store.getState().welcome({ userId: 'guest', playerIndex: 1, sessionId: 'before' }, room, '');
    play(start);
    bridge.send.mockClear();
    store.getState().connection('reconnecting');
    store.getState().welcome({ userId: 'guest', playerIndex: 2, sessionId: 'after' }, room, runningNow);
    return bridge.send.mock.calls.map(([{ t, payload }]) => [t, payload]);
  };

  it.each([
    ['ended', ''],
    ['made way for another', 'epoch-2'],
  ])('takes its game out of a match that %s in the meantime, before the game hears of its seat', (_case, now) => {
    const heard = messagesOnReturn(now);
    expect(heard.map(([t]) => t)).toEqual(['net.resume', 'net.epoch.end', 'net.players']);
    expect(heard[1]).toEqual(['net.epoch.end', { epoch: 'epoch-1', tick: 0 }]);
  });

  it('leaves its game in a match that still runs', () => {
    expect(messagesOnReturn('epoch-1').map(([t]) => t)).toEqual(['net.players']);
  });
});
