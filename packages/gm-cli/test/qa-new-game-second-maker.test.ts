import { expect, it } from 'vitest';

import { NewGameQaApi } from '../src/qa-new-game-api.js';

it("leaves the second test maker's games out of a run's inventory, also from a host that names no maker", async () => {
  const games = [{ id: 'g_first', maker: 'maker' }, { id: 'g_second', maker: 'maker-2' }, { id: 'g_older_host' }];
  const api = new NewGameQaApi('http://127.0.0.1:1', 'token', () =>
    Promise.resolve(Response.json({ games, instanceRepo: 'instance/games', plannerChildrenParked: true })),
  );
  const inventory = await api.games();
  expect(inventory.games.map(({ id }) => id)).toEqual(['g_first', 'g_older_host']);
  expect(inventory).toMatchObject({ instanceRepo: 'instance/games', plannerChildrenParked: true });
});
