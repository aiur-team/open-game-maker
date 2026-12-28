import { expect, it, vi } from 'vitest';

import { createRelayRoom } from '../src/rooms/client.js';
import { makeDeps } from './helpers.js';

const room = { gameId: 'g-1', branchId: 'main', buildId: 'build-1', ownerId: 'u-owner', maxPlayers: 2, minPlayers: 2 };
const refused = () => Response.json({ error: 'invalid room' }, { status: 400 });

/* The API and the rooms server are deployed at different times. */
it('names the fewest players, and still gets a room from a relay that does not know them', async () => {
  const relay = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(refused())
    .mockResolvedValueOnce(Response.json({ roomId: 'room-1' }, { status: 201 }));
  expect(await createRelayRoom(makeDeps(), room, relay)).toEqual({ roomId: 'room-1' });
  expect(relay.mock.calls[0]?.[1]?.body).toContain('"minPlayers":2');
  expect(relay.mock.calls[1]?.[1]?.body).not.toContain('minPlayers');
});

it('asks once when the relay refuses a room without the field', async () => {
  const relay = vi.fn<typeof fetch>().mockResolvedValue(refused());
  await expect(createRelayRoom(makeDeps(), { ...room, minPlayers: undefined }, relay)).rejects.toThrow();
  expect(relay).toHaveBeenCalledOnce();
});
