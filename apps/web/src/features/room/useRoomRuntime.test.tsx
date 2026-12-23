import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { Envelope, RoomState, ServerMessage } from '@ogm/contracts';

import type { OgmHost } from '../../app/testHook';
import { api, ApiError } from '../../lib/api/client';
import { createRoomStore } from '../../net/room-store';

const mocks = vi.hoisted(() => ({
  createRoomConnection: vi.fn(),
  roomGrantState: vi.fn(),
  storeRoomGrant: vi.fn(),
}));

vi.mock('../../net', () => ({ createRoomConnection: mocks.createRoomConnection }));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: vi.fn(),
}));
vi.mock('../../routes/join/grant-store', () => ({
  roomGrantState: mocks.roomGrantState,
  storeRoomGrant: mocks.storeRoomGrant,
}));

import { useRoomRuntime } from './useRoomRuntime';

const state: RoomState = {
  protocol: 1,
  pin: { gameId: 'game', branchId: 'main', buildId: 'build' },
  ownerId: 'owner',
  editorSessionId: 'owner-session',
  phase: 'editing',
  phaseAt: 1_000,
  playRev: 2,
  lastRev: 3,
  maxPlayers: 4,
  members: {},
  presence: { selection: [], privateMode: false },
};

beforeEach(() => {
  mocks.createRoomConnection.mockReset();
  mocks.roomGrantState.mockReset();
  mocks.storeRoomGrant.mockReset();
  vi.mocked(api).mockReset();
});

it.each([false, true])(
  'uses design sync = %s after reloading a play room based on inspection access',
  async (canInspect) => {
    const store = createRoomStore();
    const join = vi.fn().mockResolvedValue(undefined);
    const fresh = {
      roomId: 'room-1',
      grant: 'fresh-secret',
      pin: state.pin,
      roomsUrl: 'wss://rooms.test',
      initialPhase: 'playing',
    };
    mocks.roomGrantState.mockReturnValue(null);
    vi.mocked(api).mockResolvedValue(fresh);
    mocks.storeRoomGrant.mockImplementation((input) => {
      const stored = { ...input, expiresAt: 2_000 };
      mocks.roomGrantState.mockReturnValue(stored);
      return stored;
    });
    mocks.createRoomConnection.mockReturnValue({
      client: { store, join, send: vi.fn(), leave: vi.fn() },
      forwarding: { handleGameMessage: vi.fn(), detach: vi.fn() },
      destroy: vi.fn().mockResolvedValue(undefined),
    });
    const frame = { sendRoomMessage: vi.fn<(envelope: Envelope<string, unknown>) => void>() };

    renderHook(() => useRoomRuntime({ frame, roomId: 'room-1', testMode: false, canInspect }));

    await waitFor(() => expect(api).toHaveBeenCalledWith('/rooms/room-1/grant'));
    await waitFor(() => expect(join).toHaveBeenCalledWith(expect.objectContaining({ grant: 'fresh-secret' })));
    expect(mocks.storeRoomGrant).toHaveBeenCalledWith(fresh);
    expect(mocks.createRoomConnection).toHaveBeenCalledWith(expect.objectContaining({ syncDesign: canInspect }));
  },
);

it('waits for the network after a reload, and says why when the API refuses', async () => {
  mocks.roomGrantState.mockReturnValue(null);
  vi.mocked(api)
    .mockRejectedValueOnce(new TypeError('Load failed'))
    .mockRejectedValueOnce(new TypeError('Load failed'))
    .mockRejectedValueOnce(new ApiError(410, { error: 'room_ended' }));
  const frame = { sendRoomMessage: vi.fn() };
  const { result } = renderHook(() => useRoomRuntime({ frame, roomId: 'room-1', testMode: false }));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
  expect(result.current.snapshot).toMatchObject({ status: 'connecting' });
  await waitFor(() =>
    expect(result.current.snapshot).toMatchObject({ status: 'rejected', rejection: { code: 'ROOM_ENDED' } }),
  );
});

afterEach(() => {
  delete window.__ogmHost;
});

it('handles a game room request before a room connection exists', async () => {
  const frame = {
    sendRoomMessage: vi.fn(),
    state: () => ({
      bridgeState: 'ready' as const,
      dropped: 0,
      manifest: { net: { authority: 'per-seat' as const } } as import('@ogm/contracts').GameManifest,
    }),
  };
  const activateRoom = vi.fn();
  const room = { roomId: 'room-1', grant: 'secret', pin: state.pin, roomsUrl: 'wss://rooms.test' };
  const store = createRoomStore();
  const forwarding = { handleGameMessage: vi.fn(), detach: vi.fn() };
  mocks.roomGrantState.mockReturnValue({ ...room, expiresAt: 2_000 });
  mocks.createRoomConnection.mockReturnValue({
    client: { store, join: vi.fn(), send: vi.fn(), leave: vi.fn() },
    forwarding,
    destroy: vi.fn().mockResolvedValue(undefined),
  });
  vi.mocked(api)
    .mockResolvedValueOnce(room)
    .mockResolvedValueOnce({ url: `${window.location.origin}/join/token` });
  const { result, rerender } = renderHook(
    ({ roomId }: { roomId?: string }) =>
      useRoomRuntime({
        frame,
        roomId,
        testMode: false,
        gameId: 'game',
        branchId: 'main',
        buildId: 'build',
        activateRoom,
      }),
    { initialProps: { roomId: undefined as string | undefined } },
  );
  act(() =>
    result.current.handleGameMessage({
      v: 1,
      id: 'request',
      t: 'net.room.create',
      payload: { requestId: 'r1', maxPlayers: 2 },
    }),
  );
  await waitFor(() => expect(activateRoom).toHaveBeenCalledWith(room));
  expect(api).toHaveBeenCalledWith(
    '/games/game/rooms',
    expect.objectContaining({ json: expect.objectContaining({ mode: 'per-seat' }) }),
  );
  expect(frame.sendRoomMessage).not.toHaveBeenCalledWith(expect.objectContaining({ t: 'net.room.result' }));
  rerender({ roomId: 'room-1' });
  await waitFor(() => expect(mocks.createRoomConnection).toHaveBeenCalled());
  act(() => store.getState().welcome({ userId: 'owner', playerIndex: 0, sessionId: 'owner-session' }, state));
  await waitFor(() =>
    expect(frame.sendRoomMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'net.room.result',
        payload: expect.objectContaining({ requestId: 'r1', ok: true }),
      }),
    ),
  );
  const ready = { v: 1 as const, id: 'ready', t: 'net.ready', payload: { ready: true } };
  act(() => result.current.handleGameMessage(ready));
  expect(forwarding.handleGameMessage).toHaveBeenCalledWith(ready);
});

it('answers a join by code at once during a match, and keeps the room until the match is over', async () => {
  const frame = { sendRoomMessage: vi.fn() };
  const store = createRoomStore();
  const cancelRoom = vi.fn();
  const room = { roomId: 'room-1', grant: 'secret', pin: state.pin, roomsUrl: 'wss://rooms.test' };
  mocks.roomGrantState.mockReturnValue({ ...room, expiresAt: 2_000 });
  mocks.createRoomConnection.mockReturnValue({
    client: { store, join: vi.fn(), send: vi.fn(), leave: vi.fn() },
    forwarding: { handleGameMessage: vi.fn(), detach: vi.fn() },
    destroy: vi.fn().mockResolvedValue(undefined),
  });
  vi.mocked(api).mockResolvedValueOnce(room);
  const activateRoom = vi.fn();
  const here = { frame, testMode: false, gameId: 'game', branchId: 'main', buildId: 'build', activateRoom, cancelRoom };
  const { result, rerender } = renderHook(({ roomId }: { roomId?: string }) => useRoomRuntime({ ...here, roomId }), {
    initialProps: { roomId: undefined as string | undefined },
  });
  act(() =>
    result.current.handleGameMessage({
      v: 1,
      id: 'request',
      t: 'net.room.join',
      payload: { requestId: 'r1', invite: '0123' },
    }),
  );
  await waitFor(() => expect(activateRoom).toHaveBeenCalledWith(room));
  rerender({ roomId: 'room-1' });
  await waitFor(() => expect(mocks.createRoomConnection).toHaveBeenCalled());

  act(() => store.getState().connection('waiting'));
  await waitFor(() =>
    expect(frame.sendRoomMessage).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'net.room.result', payload: { requestId: 'r1', ok: true } }),
    ),
  );
  expect(result.current.snapshot).toMatchObject({ status: 'waiting' });
  expect(cancelRoom).not.toHaveBeenCalled();
});

it('joins from the matching memory grant and adapts frame messages', async () => {
  const store = createRoomStore();
  const join = vi.fn().mockResolvedValue(undefined);
  const forwarding = { handleGameMessage: vi.fn(), detach: vi.fn() };
  const destroy = vi.fn().mockResolvedValue(undefined);
  mocks.roomGrantState.mockReturnValue({
    roomId: 'room-1',
    grant: 'secret',
    expiresAt: 2_000,
    pin: state.pin,
    roomsUrl: 'wss://rooms.test',
  });
  mocks.createRoomConnection.mockReturnValue({
    client: { store, join, send: vi.fn(), leave: vi.fn() },
    forwarding,
    destroy,
  });
  const frame = { sendRoomMessage: vi.fn() };

  const { result, rerender, unmount } = renderHook(
    ({ currentFrame }) => useRoomRuntime({ frame: currentFrame, roomId: 'room-1', testMode: false }),
    { initialProps: { currentFrame: frame } },
  );

  await waitFor(() => expect(join).toHaveBeenCalledWith(expect.objectContaining({ roomId: 'room-1' })));
  act(() => store.getState().welcome({ userId: 'owner', playerIndex: 0, sessionId: 'owner-session' }, state));
  expect(result.current.snapshot).toMatchObject({ status: 'connected', role: 'host' });

  const envelope: Envelope<string, unknown> = { v: 1, id: 'game-1', t: 'ready', payload: {} };
  result.current.handleGameMessage(envelope);
  expect(forwarding.handleGameMessage).toHaveBeenCalledWith(envelope);

  rerender({ currentFrame: { sendRoomMessage: vi.fn() } });
  await waitFor(() => expect(destroy).toHaveBeenNthCalledWith(1, false));
  unmount();
  await waitFor(() => expect(destroy).toHaveBeenNthCalledWith(2, true));
});

it('detaches before acknowledging leave even if the transport is slow', async () => {
  const store = createRoomStore();
  const destroy = vi.fn(() => new Promise<void>(() => {}));
  const forwarding = { handleGameMessage: vi.fn(), detach: vi.fn() };
  mocks.roomGrantState.mockReturnValue({
    roomId: 'room-1',
    grant: 'secret',
    expiresAt: 2_000,
    pin: state.pin,
    roomsUrl: 'wss://rooms.test',
  });
  mocks.createRoomConnection.mockReturnValue({
    client: { store, join: vi.fn(), send: vi.fn(), leave: vi.fn() },
    forwarding,
    destroy,
  });
  const frame = { sendRoomMessage: vi.fn<(envelope: Envelope<string, unknown>) => void>() };
  const cancelRoom = vi.fn();
  const { result } = renderHook(() =>
    useRoomRuntime({
      frame,
      roomId: 'room-1',
      testMode: false,
      gameId: 'game',
      branchId: 'main',
      buildId: 'build',
      activateRoom: vi.fn(),
      cancelRoom,
    }),
  );
  await waitFor(() => expect(mocks.createRoomConnection).toHaveBeenCalled());
  act(() =>
    result.current.handleGameMessage({ v: 1, id: 'request', t: 'net.room.leave', payload: { requestId: 'r1' } }),
  );
  await waitFor(() =>
    expect(frame.sendRoomMessage).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'net.room.result', payload: { requestId: 'r1', ok: true } }),
    ),
  );
  expect(destroy).toHaveBeenCalledOnce();
  expect(cancelRoom).toHaveBeenCalledOnce();
  expect(frame.sendRoomMessage.mock.calls.map(([envelope]) => envelope.t)).toEqual([
    'net.room.detached',
    'net.room.result',
  ]);
});

it('installs a socket-free fake session on the browser test hook', async () => {
  window.__ogmHost = {
    version: 1,
    route: () => '/g/game',
    navigate: vi.fn(),
    register: vi.fn(),
    get: vi.fn(),
    snapshot: () => ({ route: '/g/game', registered: [] }),
  } satisfies OgmHost;

  const frame = { sendRoomMessage: vi.fn() };
  const { result } = renderHook(() => useRoomRuntime({ frame, roomId: undefined, testMode: true }));
  const room = (
    window.__ogmHost as OgmHost & {
      room?: { fake: { emit(message: ServerMessage): void } };
    }
  ).room;
  expect(room?.fake).toBeDefined();

  act(() => {
    room?.fake.emit({
      t: 'welcome',
      you: { userId: 'watcher', playerIndex: 1, sessionId: 'watcher-session' },
      state,
    });
    room?.fake.emit({
      t: 'design.tx',
      tx: {
        branchId: 'main',
        rev: 4,
        baseRev: 3,
        actor: 'owner',
        kind: 'manual',
        patches: [{ op: 'add', path: ['globals', 'gravity'], value: 9 }],
      },
    });
  });

  await waitFor(() => expect(result.current.snapshot).toMatchObject({ status: 'connected', role: 'peer' }));
  expect(frame.sendRoomMessage).toHaveBeenNthCalledWith(1, {
    v: 1,
    id: 'fake-room-design-1',
    t: 'design.apply',
    payload: { rev: 3, doc: { schemaVersion: 1, globals: {}, entities: {} }, patches: [] },
  });
  expect(frame.sendRoomMessage).toHaveBeenNthCalledWith(2, {
    v: 1,
    id: 'fake-room-design-2',
    t: 'design.apply',
    payload: {
      rev: 4,
      doc: { schemaVersion: 1, globals: { gravity: 9 }, entities: {} },
      patches: [{ op: 'add', path: ['globals', 'gravity'], value: 9 }],
    },
  });
  expect(mocks.createRoomConnection).not.toHaveBeenCalled();
});
