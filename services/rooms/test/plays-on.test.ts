import { afterAll, beforeAll, expect, it } from 'vitest';

import { type Harness, connect, newRoom, sleep, startHarness, waitFor } from './helpers.js';

let harness: Harness;
beforeAll(async () => {
  harness = await startHarness();
});
afterAll(async () => {
  await harness.testServer.shutdown();
});

// The game puts the computer in a missing player's place. A page that has not read the game's manifest yet, or an older
// app, still asks for a pause, and it would stop the match for everybody.
it('goes on through a menu, a hidden page and a broken connection when nobody waits for a player', async () => {
  const options = { protocol: 2, mode: 'host', maxPlayers: 2, startLeadMs: 500, pauseOnDisconnect: false } as const;
  const room = await newRoom(harness.testServer, { ...options, initialPhase: 'playing' });
  const owner = await connect(harness.testServer, room, 'owner', 'owner');
  const guest = await connect(harness.testServer, room, 'guest', 'player');
  const pauses: unknown[] = [];
  for (const type of ['match.pause', 'net.pause']) guest.onMessage(type, (message: unknown) => pauses.push(message));
  owner.send('net.start.request', { force: true });
  await waitFor(() => room.state.epoch !== '', 'epoch minted');
  await waitFor(() => Date.now() > room.state.startAt + 100, 'under way', 2_000);

  owner.send('match.pause.request', {});
  owner.send('match.pause.request', { away: true });
  await sleep(500);
  await owner.leave(false);
  await sleep(500);

  expect(room.state).toMatchObject({ matchPausedBy: '', pausedAt: 0 });
  expect(pauses).toEqual([]);
}, 20_000);
