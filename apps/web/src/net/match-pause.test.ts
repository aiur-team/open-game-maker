import type { RoomServerMessage } from '@ogm/contracts/browser';
import { expect, it, vi } from 'vitest';

import { MatchPause } from './match-pause';
import { createRoomStore } from './room-store';

it('names the missing players the others voted to go on without, and nobody for an ordinary pause', () => {
  const store = createRoomStore();
  const pause = new MatchPause(store, () => 0, vi.fn());
  const receive = (message: RoomServerMessage) => pause.receive(message);
  const seat = { team: 0, connected: true, ready: true, spectator: false };
  const seats = (forfeited: boolean): RoomServerMessage => ({
    t: 'net.seats',
    epoch: 'e1',
    spectators: [],
    seats: [
      { ...seat, seat: 0, userId: 'owner-1', name: 'Kevin', forfeited: false },
      { ...seat, seat: 1, userId: 'sam-1', name: 'Sam', connected: false, forfeited },
    ],
  });
  receive({ t: 'match.pause', by: 'sam-1', name: 'Sam' });
  expect(receive(seats(false))).toBe(false);
  expect(store.getState().matchPause?.without).toBeUndefined();
  const voters = [{ userId: 'owner-1', name: 'Kevin', yes: true }];
  receive({ t: 'match.away', epoch: 'e1', away: [{ userId: 'sam-1', name: 'Sam' }], voters, opensAt: 0 });
  // The room forfeits the seat, closes the vote, then counts down, in that order.
  expect(receive(seats(true))).toBe(false);
  receive({ t: 'match.away', epoch: 'e1', away: [], voters: [], opensAt: 0 });
  receive({ t: 'match.resume', at: 3000 });
  expect(store.getState().matchPause).toEqual({ by: 'sam-1', name: 'Sam', resumeAt: 3000, without: ['Sam'] });
  receive({ t: 'match.pause', by: 'owner-1', name: 'Kevin' });
  expect(store.getState().matchPause).toEqual({ by: 'owner-1', name: 'Kevin', resumeAt: 0 });
  pause.cancel();
});
