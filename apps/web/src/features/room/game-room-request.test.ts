import { beforeEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '../../lib/api/client';
import { notifyState } from '../../lib/notify/slice';
import { frameRoomFacts, handleGameRoomRequest } from './game-room-request';

vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: vi.fn(),
}));
const mockApi = vi.mocked(api);
const room = {
  roomId: 'room',
  grant: 'secret',
  pin: { gameId: 'game', branchId: 'main', buildId: 'build' },
  roomsUrl: 'wss://rooms.test',
};
const message = (t: string, payload: unknown) => ({ v: 1 as const, id: 'test', t, payload });
const leave = vi.fn().mockResolvedValue(undefined);
beforeEach(() => mockApi.mockReset());

it('leaves through the host without exposing a room grant', async () => {
  const send = vi.fn();
  const activate = vi.fn().mockResolvedValue(undefined);
  leave.mockClear();
  await handleGameRoomRequest(message('net.room.leave', { requestId: 'leave' }), {
    gameId: 'game',
    branchId: 'main',
    roomId: 'room',
    send,
    activate,
    leave,
  });
  expect(leave).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ payload: { requestId: 'leave', ok: true } }));
  expect(mockApi).not.toHaveBeenCalled();
});

it('creates a room with host-controlled build and returns only its invitation', async () => {
  mockApi.mockResolvedValueOnce(room).mockResolvedValueOnce({ url: `${window.location.origin}/join/token` });
  const send = vi.fn();
  const activate = vi.fn().mockResolvedValue(undefined);
  await handleGameRoomRequest(message('net.room.create', { requestId: 'one', maxPlayers: 2 }), {
    gameId: 'game',
    branchId: 'main',
    buildId: 'build',
    authorityMode: 'per-seat',
    send,
    activate,
    leave,
  });
  expect(mockApi).toHaveBeenCalledWith(
    '/games/game/rooms',
    expect.objectContaining({
      method: 'POST',
      json: {
        branchId: 'main',
        buildId: 'build',
        maxPlayers: 2,
        protocol: 2,
        requireMatch: true,
        initialPhase: 'playing',
        mode: 'per-seat',
      },
    }),
  );
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      t: 'net.room.result',
      payload: { requestId: 'one', ok: true, invite: `${window.location.origin}/join/token` },
    }),
  );
  expect(activate).toHaveBeenCalledWith(room, expect.any(AbortSignal));
  expect(JSON.stringify(send.mock.calls)).not.toContain('secret');
});

it.each([
  [`${window.location.origin}/join/token`, 'token'],
  [' 0123 ', '0123'],
  ['12BC34', '12bc34'],
  ['12b-c3O', '12bc30'],
  [`${window.location.origin}/castle-game/join/12bc34`, '12bc34'],
])('joins %s without exposing its grant to the game', async (invite, reference) => {
  mockApi.mockResolvedValueOnce(room);
  const send = vi.fn();
  const activate = vi.fn().mockResolvedValue(undefined);
  await handleGameRoomRequest(message('net.room.join', { requestId: 'two', invite }), {
    gameId: 'game',
    branchId: 'main',
    buildId: 'build',
    send,
    activate,
    leave,
  });
  expect(mockApi).toHaveBeenCalledWith(`/join/${reference}?gameId=game&branchId=main&buildId=build`, {
    signal: expect.any(AbortSignal),
  });
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ payload: { requestId: 'two', ok: true } }));
  expect(activate).toHaveBeenCalledWith(room, expect.any(AbortSignal));
});

it('rejects external invitations and requests while already in a room', async () => {
  const send = vi.fn();
  const activate = vi.fn().mockResolvedValue(undefined);
  const options = { gameId: 'game', branchId: 'main', buildId: 'build', send, activate, leave };
  await handleGameRoomRequest(
    message('net.room.join', { requestId: 'three', invite: 'https://evil.test/join/token' }),
    options,
  );
  await handleGameRoomRequest(message('net.room.create', { requestId: 'four', maxPlayers: 2 }), {
    ...options,
    roomId: 'existing',
  });
  expect(mockApi).not.toHaveBeenCalled();
  expect(send.mock.calls.map(([reply]) => reply.payload.ok)).toEqual([false, false]);
  expect(activate).not.toHaveBeenCalled();
});

it.each([
  ['a full room', () => Promise.reject(new Error('{"code":"ROOM_FULL","max":4}')), 'Room is full (4)'],
  ['a room that ended', () => Promise.reject(new ApiError(410, { error: 'room_ended' })), 'Room ended'],
  ['a wrong code', () => Promise.reject(new ApiError(410, { error: 'invite_gone' })), undefined],
])('says what is wrong with %s, which the game cannot know', async (_case, activate, text) => {
  mockApi.mockResolvedValueOnce(room);
  const send = vi.fn();
  const before = notifyState().toasts.length;
  await handleGameRoomRequest(message('net.room.join', { requestId: 'five', invite: '0123' }), {
    gameId: 'game',
    branchId: 'main',
    buildId: 'build',
    send,
    activate,
    leave,
  });
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({ payload: { requestId: 'five', ok: false, error: 'Room request failed' } }),
  );
  const said = notifyState().toasts.slice(before);
  expect(said.map((toast) => toast.text)).toEqual(text ? [text] : []);
});

it('names the fewest players, and still gets a room from an API that does not know them', async () => {
  mockApi
    .mockRejectedValueOnce(new ApiError(400, null))
    .mockResolvedValueOnce(room)
    .mockResolvedValueOnce({ url: `${window.location.origin}/join/token` });
  const send = vi.fn();
  const activate = vi.fn().mockResolvedValue(undefined);
  await handleGameRoomRequest(message('net.room.create', { requestId: 'one', maxPlayers: 2 }), {
    gameId: 'game',
    branchId: 'main',
    buildId: 'build',
    minPlayers: 2,
    send,
    activate,
    leave,
  });
  expect(mockApi.mock.calls[0]![1]?.json).toHaveProperty('minPlayers', 2);
  expect(mockApi.mock.calls[1]![1]?.json).not.toHaveProperty('minPlayers');
  expect(activate).toHaveBeenCalledWith(room, expect.any(AbortSignal));
});

it('opens the invite page of a room on another build, which loads that build', async () => {
  mockApi.mockRejectedValueOnce(new ApiError(409, { error: 'room_pin_mismatch' }));
  const send = vi.fn();
  const open = vi.fn();
  const activate = vi.fn().mockResolvedValue(undefined);
  const options = { gameId: 'game', branchId: 'main', buildId: 'build', send, activate, leave, open };
  await handleGameRoomRequest(message('net.room.join', { requestId: 'six', invite: '12bc34' }), options);
  expect(open).toHaveBeenCalledExactlyOnceWith('/join/12bc34');
  expect(activate).not.toHaveBeenCalled();
  mockApi.mockRejectedValueOnce(new ApiError(410, { error: 'invite_gone' }));
  await handleGameRoomRequest(message('net.room.join', { requestId: 'seven', invite: '12bc34' }), options);
  expect(open).toHaveBeenCalledOnce();
});

// Without this the room stops the match for everybody while one player's connection is broken.
it('asks for a room that goes on without a missing player when the game says so', async () => {
  const net = { authority: 'host', whenPlayerAway: 'play-on' } as const;
  mockApi.mockResolvedValueOnce(room).mockResolvedValueOnce({ url: 'https://example.org/join/1' });
  await handleGameRoomRequest(message('net.room.create', { requestId: 'on', maxPlayers: 4 }), {
    ...{ gameId: 'game', branchId: 'main', buildId: 'build', send: vi.fn(), activate: vi.fn(), leave },
    ...frameRoomFacts({ net }),
  });
  expect(mockApi.mock.calls[0]![1]?.json).toMatchObject({ mode: 'host', pauseOnDisconnect: false });
  expect(frameRoomFacts({ net: { authority: 'per-seat' } })).not.toHaveProperty('pauseOnDisconnect');
});
