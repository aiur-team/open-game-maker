import type { RoomState } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { RoomClient, type RoomTransport } from './room-client';
import { createRoomStore } from './room-store';

const pin = { gameId: 'game-1', branchId: 'main', buildId: 'build-1' };
const member = { role: 'owner', connected: true } as const;
const seat = { team: 0, connected: true, ready: true, spectator: false };

function fakeRoom() {
  const handlers = new Set<(type: string | number, payload: unknown) => void>();
  const stateListeners = new Set<(state: unknown) => void>();
  const listen = <T>(set: Set<T>) => Object.assign((listener: T) => void set.add(listener), { remove: vi.fn() });
  const room = {
    sessionId: 'session-1',
    reconnectionToken: 'room-1:token',
    reconnection: { enabled: true },
    send: vi.fn(),
    leave: vi.fn(async () => 1000),
    onStateChange: listen(stateListeners),
    onLeave: listen(new Set()),
    onMessage: (_type: '*', listener: (type: string | number, payload: unknown) => void) => {
      handlers.add(listener);
      return () => handlers.delete(listener);
    },
  } as unknown as RoomTransport;
  const emit = (type: string, payload: object) => handlers.forEach((handler) => handler(type, payload));
  const sync = (state: object) => stateListeners.forEach((listener) => listener(state));
  return { room, emit, sync };
}

/** The room's state for a running match that `pausedBy` holds; Dev is missing and his seat may be forfeited. */
function roomState(pausedBy: string, devForfeited: boolean, resumeAt = 0) {
  const state: RoomState = {
    protocol: 1,
    pin,
    ownerId: 'ada-1',
    editorSessionId: 'session-1',
    phase: 'playing',
    phaseAt: 1,
    playRev: 0,
    lastRev: 1,
    maxPlayers: 4,
    members: {
      'ada-1': { ...member, userId: 'ada-1', name: 'Ada', playerIndex: 0, sessions: ['session-1'] },
    },
    presence: { selection: [], privateMode: false },
  };
  const names: Record<string, string> = { 'ada-1': 'Ada', 'bo-1': 'Bo', 'dev-1': 'Dev' };
  return {
    ...state,
    protocol: 2,
    seats: [
      { ...seat, seat: 0, userId: 'ada-1', name: 'Ada', forfeited: false },
      { ...seat, seat: 1, userId: 'bo-1', name: 'Bo', forfeited: false },
      { ...seat, seat: 2, userId: 'dev-1', name: 'Dev', connected: false, forfeited: devForfeited },
    ],
    spectators: [],
    epoch: 'e1',
    startAt: 0,
    pausedAt: 1,
    primarySeat: 0,
    seed: 0,
    rulesetHash: '',
    matchPausedBy: pausedBy,
    matchPauseName: names[pausedBy],
    matchResumeAt: resumeAt,
  };
}

it('keeps the players the vote went on without when the room state comes in, until somebody else pauses', async () => {
  vi.useFakeTimers();
  const { room, emit, sync } = fakeRoom();
  const store = createRoomStore();
  const client = new RoomClient({
    roomsUrl: 'ws://rooms.test',
    store,
    clientFactory: () => ({ joinById: async () => room, reconnect: async () => room }),
  });
  await client.join({ roomId: 'room-1', grant: 'secret-grant', pin, expiresAt: Date.now() + 120_000 });
  sync(roomState('dev-1', false));
  emit('match.pause', { by: 'dev-1', name: 'Dev' });
  const voters = ['ada-1', 'bo-1'].map((userId) => ({ userId, name: userId, yes: true }));
  emit('match.away', { epoch: 'e1', away: [{ userId: 'dev-1', name: 'Dev' }], voters, opensAt: 0 });
  // The room forfeits Dev's seat, closes the vote, counts down, and its state follows.
  emit('net.seats', { epoch: 'e1', seats: roomState('dev-1', true).seats, spectators: [] });
  emit('match.away', { epoch: 'e1', away: [], voters: [], opensAt: 0 });
  const at = Date.now() + 3000;
  emit('match.resume', { at });
  sync(roomState('dev-1', true, at));
  expect(store.getState().matchPause).toEqual({ by: 'dev-1', name: 'Dev', resumeAt: at, without: ['Dev'] });
  sync(roomState('bo-1', true));
  expect(store.getState().matchPause).toEqual({ by: 'bo-1', name: 'Bo', resumeAt: 0 });
  vi.useRealTimers();
});

it('says that its own line is quiet once the room leaves two pings in a row unanswered, until it hears it again', async () => {
  vi.useFakeTimers();
  const { room, emit, sync } = fakeRoom();
  const store = createRoomStore();
  const client = new RoomClient({
    roomsUrl: 'ws://rooms.test',
    store,
    clientFactory: () => ({ joinById: async () => room, reconnect: vi.fn() }),
  });
  await client.join({ roomId: 'room-1', grant: 'grant', pin, expiresAt: Date.now() + 600_000 });
  sync(roomState('', false));
  for (let second = 0; second < 5; second += 1) {
    emit('pong', { c: 0, s: 0 });
    await vi.advanceTimersByTimeAsync(1_000);
  }
  expect(store.getState().quiet).toBeUndefined();
  emit('pong', { c: 0, s: 0 });
  await vi.advanceTimersByTimeAsync(2_000);
  expect(store.getState().quiet).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(store.getState().quiet).toBe(true);
  emit('net.tick', { epoch: 'e1', serverTime: 1, tick: 1 });
  expect(store.getState().quiet).toBeUndefined();
  await client.leave();
  vi.useRealTimers();
});
