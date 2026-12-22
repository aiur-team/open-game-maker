import { MATCH_RUNNING_STATUS } from '@ogm/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { RoomClient } from './room-client';
import { createRoomStore } from './room-store';

/* The page of somebody whom a running match no longer lets in (#3875). */
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function openPage() {
  const running = Object.assign(new Error('{"code":"ROOM_FULL","max":2}'), { code: MATCH_RUNNING_STATUS });
  const joinById = vi.fn(() => Promise.reject(running));
  const fetchGrant = vi.fn();
  const store = createRoomStore();
  store.setState({ matchPause: { by: 'guest', name: 'Guest', resumeAt: 0 } });
  const clientFactory = () => ({ joinById, reconnect: vi.fn() });
  const client = new RoomClient({ roomsUrl: 'ws://rooms.test', store, fetchGrant, clientFactory });
  const pin = { gameId: 'game-1', branchId: 'main', buildId: 'build-1' };
  void client.join({ roomId: 'room-1', grant: 'secret-grant', pin, expiresAt: Date.now() + 600_000 });
  return { client, fetchGrant, joinById, store };
}

it('asks again with the grant it has, and is no longer in the pause of that match', async () => {
  const { fetchGrant, joinById, store } = openPage();
  await vi.advanceTimersByTimeAsync(4_000);
  expect(joinById).toHaveBeenCalledTimes(3);
  expect(fetchGrant).not.toHaveBeenCalled();
  expect(store.getState()).toMatchObject({ status: 'waiting', rejection: undefined, matchPause: undefined });
});

it('stops asking when the player goes', async () => {
  const { client, joinById, store } = openPage();
  await vi.advanceTimersByTimeAsync(2_000);
  await client.leave();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(joinById).toHaveBeenCalledTimes(2);
  expect(store.getState().status).toBe('idle');
});
