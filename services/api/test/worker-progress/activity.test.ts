import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import type { AiurClient } from '@ogm/aiur-client';
import workerRoutes from '../../src/worker-progress/routes.js';
import { asUser, installUsers } from '../helpers.js';
import { ids, world } from '../builds/fixtures.js';

it('includes scoped queued tickets in the activity feed without changing the worker feed', async () => {
  const { deps, app } = world();
  deps.db
    .update(schema.games)
    .set({ githubOwner: 'owner', githubRepo: 'game' })
    .where(eq(schema.games.id, ids.game))
    .run();
  deps.registry.trackerTickets = async () => ({
    stale: false,
    tickets: [
      {
        ticket: '12',
        title: 'Queued task',
        labels: ['game:castle-game', 'agent:todo'],
        closedAt: null,
        updatedAt: '2026-11-01T00:00:00Z',
        outcome: 'Closed',
        url: 'https://example.test/12',
      },
    ],
  });
  deps.aiurClientForGame = async () => ({ state: async () => ({ running: [] }) }) as unknown as AiurClient;
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'u_qa_player',
      platformRole: 'qa',
      capability: 'player',
      email: 'qa@example.test',
    },
  ]);
  app.route('/api/v1', workerRoutes);
  const read = async (query: string) => {
    const response = await app.request(`http://example.test/api/v1/games/${ids.game}/workers${query}`, {
      headers: asUser(ids.user),
    });
    expect(response.status).toBe(200);
    return response.json();
  };
  const qaDetail = await app.request(`http://example.test/api/v1/games/${ids.game}/tickets/12/detail?activity=1`, {
    headers: asUser('u_qa_player'),
  });
  expect(qaDetail.status).toBe(403);
  for (const path of [
    `/games/${ids.game}/workers`,
    `/games/${ids.game}/tickets/completed`,
    `/games/${ids.game}/tickets/12/detail`,
    `/games/${ids.game}/tickets/12/conversation`,
  ]) {
    const response = await app.request(`http://example.test/api/v1${path}`, { headers: asUser('u_qa_player') });
    expect(response.status).toBe(403);
  }
  expect(await read('')).toMatchObject({ workers: [] });
  expect(await read('?activity=1')).toMatchObject({ workers: [{ ticket: '12', state: 'todo', title: 'Queued task' }] });
});
