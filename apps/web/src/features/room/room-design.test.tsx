import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { GameFrameOptions } from '@gm/host';
import type { DesignDoc, GameManifest, RoomState, ServerMessage } from '@ogm/contracts/browser';

import { api } from '../../lib/api/client';
import { clearRoomGrant } from '../../routes/join/grant-store';
import { mountGameFrame, type GameFrameController } from '../editor/frame';
import { useRoomRuntime } from './useRoomRuntime';

/* The socket is the only fake part between the room and the frame. */
const socket = vi.hoisted(() => {
  const listeners = new Set<(type: string, payload: unknown) => void>();
  return {
    listeners,
    room: {
      sessionId: 'guest-session',
      reconnectionToken: 'room-1:token',
      send: () => undefined,
      leave: async () => 1000,
      onStateChange: Object.assign(() => undefined, { remove: () => undefined }),
      onLeave: Object.assign(() => undefined, { remove: () => undefined }),
      onMessage: (_type: string, listener: (type: string, payload: unknown) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
});
vi.mock('@colyseus/sdk', () => ({
  Client: class {
    joinById = async () => socket.room;
  },
}));
vi.mock('../../lib/api/client', () => ({ api: vi.fn() }));

const pin = { gameId: 'game', branchId: 'main', buildId: 'build' };
/** The game's history: its first version had no `size`, which today's build needs. */
const designAt = (rev: number): DesignDoc => ({
  schemaVersion: 1,
  globals: rev === 0 ? { speed: 1 } : { speed: 2, size: rev },
  entities: {},
});
const lobby: RoomState = {
  protocol: 2,
  pin,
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
let controller: GameFrameController | undefined;

beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === '/rooms/room-1/grant')
      return { roomId: 'room-1', grant: 'secret', pin, roomsUrl: 'wss://rooms.test', initialPhase: 'playing' };
    const rev = Number(new URL(path, 'https://api.test').searchParams.get('rev'));
    return { rev, doc: designAt(rev) };
  });
});
afterEach(() => {
  controller?.dispose();
  clearRoomGrant();
  socket.listeners.clear();
});

/** Today's build with its own design. Like the SDK, it refuses a design it cannot read and keeps the one it has. */
function startGame() {
  let options!: GameFrameOptions;
  let design: DesignDoc | undefined;
  let sent = 0;
  let applied: ((payload: never, replyTo?: string) => void) | undefined;
  const send = (type: string, payload: unknown) => {
    const id = `sent-${(sent += 1)}`;
    if (type !== 'design.apply') return id;
    const { rev, doc } = payload as { rev: number; doc: DesignDoc };
    queueMicrotask(() => {
      if (doc.globals.size === undefined)
        return options.onError?.({ code: 'apply_failed', message: 'size: expected number', replyTo: id });
      design = doc;
      applied?.({ rev, result: 'live' } as never, id);
    });
    return id;
  };
  controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 479, doc: designAt(479) },
    create: (value) => {
      options = value;
      return {
        bridge: { dropped: 0 },
        on: (type: string, callback: (payload: never, replyTo?: string) => void) => {
          if (type === 'design.applied') applied = callback;
          return () => undefined;
        },
        setMode: vi.fn(),
        setSettings: vi.fn(),
        send: send as never,
        sendTracked: send as never,
        dispose: vi.fn(),
      };
    },
  });
  options.onReady?.({ id: 'game', title: 'Game', inputs: { actions: {} } } as GameManifest, []);
  return { frame: controller, design: () => design };
}

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve)));
const fromRoom = (message: ServerMessage) => {
  const { t, ...payload } = message;
  act(() => socket.listeners.forEach((listener) => listener(t, payload)));
  return settle();
};

it.each([
  { who: 'its owner', canInspect: true, afterAnEdit: designAt(480) },
  { who: 'a player', canInspect: false, afterAnEdit: designAt(479) },
])('keeps the design of the running game when $who joins a room', async ({ canInspect, afterAnEdit }) => {
  const { frame, design } = startGame();
  renderHook(() => useRoomRuntime({ frame, roomId: 'room-1', testMode: false, canInspect, ...pin }));
  await waitFor(() => expect(socket.listeners.size).toBe(1));

  await fromRoom({ t: 'welcome', you: { userId: 'guest', playerIndex: 1, sessionId: 'guest-session' }, state: lobby });
  expect(design()).toEqual(designAt(479));
  expect(frame.state().bridgeState).toBe('ready');

  /* The host starts editing: whoever may see that follows, and a player keeps the published game. */
  const patches = [{ op: 'replace' as const, path: ['globals', 'size'], value: 480 }];
  await fromRoom({
    t: 'design.tx',
    tx: { branchId: 'main', rev: 480, baseRev: 479, actor: 'host', kind: 'manual', patches },
  });
  expect(design()).toEqual(afterAnEdit);
  expect(frame.state().bridgeState).toBe('ready');
});
