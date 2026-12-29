import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '../../lib/api/client';
import { handleGameRoomRequest } from './game-room-request';

vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: vi.fn(),
}));
const room = {
  roomId: 'room',
  grant: 'secret',
  pin: { gameId: 'game', branchId: 'main', buildId: 'build' },
  roomsUrl: 'wss://rooms.test',
};
let visibility: DocumentVisibilityState = 'visible';
const show = (state: DocumentVisibilityState) => {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
  vi.useFakeTimers();
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  vi.mocked(api).mockReset().mockResolvedValue(room);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** Joins a room whose connection never finishes, as `useRoomRuntime` does while it still says "Connecting…". */
function joinStuckRoom() {
  const send = vi.fn();
  const cancelRoom = vi.fn();
  const activate = (_room: unknown, signal: AbortSignal) =>
    new Promise<void>((_resolve, reject) =>
      signal.addEventListener('abort', () => {
        cancelRoom();
        reject(new Error('Room connection timed out'));
      }),
    );
  void handleGameRoomRequest(
    { v: 1, id: 'test', t: 'net.room.join', payload: { requestId: 'join', invite: '/join/token' } },
    { gameId: 'game', branchId: 'main', buildId: 'build', send, activate, leave: vi.fn() },
  );
  return { send, cancelRoom };
}

it('keeps the room while the page is hidden during Connecting', async () => {
  const { send, cancelRoom } = joinStuckRoom();
  await vi.advanceTimersByTimeAsync(0);
  show('hidden');
  await vi.advanceTimersByTimeAsync(60_000);
  expect(cancelRoom).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  // The full time-out is still left once he is back.
  show('visible');
  await vi.advanceTimersByTimeAsync(25_000);
  expect(cancelRoom).toHaveBeenCalledOnce();
});

it('still times out a visible page that cannot connect', async () => {
  const { send, cancelRoom } = joinStuckRoom();
  await vi.advanceTimersByTimeAsync(24_999);
  expect(cancelRoom).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(cancelRoom).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ ok: false }) }));
});

it('counts only the visible time before and after the page was hidden', async () => {
  const { cancelRoom } = joinStuckRoom();
  await vi.advanceTimersByTimeAsync(10_000);
  show('hidden');
  await vi.advanceTimersByTimeAsync(60_000);
  show('visible');
  await vi.advanceTimersByTimeAsync(14_999);
  expect(cancelRoom).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(cancelRoom).toHaveBeenCalledOnce();
});

it('stops listening once a request ends while the page is hidden', async () => {
  show('hidden');
  const removed = vi.spyOn(document, 'removeEventListener');
  await handleGameRoomRequest(
    { v: 1, id: 'test', t: 'net.room.join', payload: { requestId: 'join', invite: 'not an invitation' } },
    { gameId: 'game', branchId: 'main', buildId: 'build', send: vi.fn(), activate: vi.fn(), leave: vi.fn() },
  );
  expect(removed).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
});
