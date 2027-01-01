import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

const user = 'u_50000000-0000-4000-8000-000000000001';
const gameId = (n: number) => `g_50000000-0000-4000-8000-00000000000${n}`;

it("refuses a plan that names another owner's game file, and stores no job", async () => {
  const deps = makeDeps();
  const email = 'creator@example.test';
  installUsers(deps, [{ kind: 'user', userId: user, platformRole: 'none', capability: 'creator', email }]);
  const game = { visibility: 'private', repoVisibility: 'private', createdAt: '2026-11-01T16:00:00.000Z' } as const;
  deps.db
    .insert(schema.games)
    .values([
      { ...game, id: gameId(1), ownerId: user, title: 'Game', slug: 'game' },
      { ...game, id: gameId(2), ownerId: 'u_someone_else', title: 'Secret', slug: 'secret' },
      { ...game, id: gameId(3), ownerId: user, title: 'Cellar', slug: 'cellar' },
    ])
    .run();
  const { app } = await makeApp(deps);
  const create = (asset: string) =>
    app.request('/api/v1/jobs', {
      method: 'POST',
      headers: { ...asUser(user), 'content-type': 'application/json' },
      body: JSON.stringify({
        ...{ gameId: gameId(1), kind: 'feature', complexity: 1 },
        plan: {
          title: 'Goblin camp',
          summary: `Plant these\n\nAsset IDs: ${JSON.stringify([asset])}`,
          scope: { included: ['camp'], excluded: [] },
          targetControls: [],
          tickets: [{ key: 'T1', skills: [], dependsOn: [], acceptanceCriteria: ['loads'] }],
        },
      }),
    });
  const refused = await create('t3:secret/model/idol');
  expect(refused.status).toBe(422);
  expect(await refused.json()).toMatchObject({ error: 'asset_not_allowed' });
  expect(deps.db.select().from(schema.jobs).all()).toEqual([]);
  expect((await create('t3:cellar/model/urn')).status).toBe(202);
});
