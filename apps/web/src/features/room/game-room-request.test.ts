import { beforeEach, expect, it, vi } from 'vitest';
import { api } from '../../lib/api/client';
import { handleGameRoomRequest } from './game-room-request';

vi.mock('../../lib/api/client', () => ({ api: vi.fn() }));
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
