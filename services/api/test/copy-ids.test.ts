import { expect, it } from 'vitest';

import { fork, world } from './forks-fixtures.js';
import { asUser } from './helpers.js';
import { ids } from './release-fixtures.js';

/* The editor of a copy asks for its jobs to show the chat, and the menu for its reports. */
it.each(['jobs', 'reports'])('lists the %s of a copy, whose id has another form', async (list) => {
  const { app } = await world();
  const { game } = (await (await fork(app)).json()) as { game: { id: string } };
  expect(game.id).toMatch(/^g_[0-9A-Z]{26}$/);
  const response = await app.request(`/api/v1/${list}?gameId=${game.id}`, { headers: asUser(ids.user) });
  expect(response.status).toBe(200);
});
