import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { X, seededApp } from './admin-fixture.js';

it("refuses a maker who registers a game in somebody else's name", async () => {
  const { deps, call } = await seededApp();
  const games = () => deps.db.select().from(schema.games).all().length;
  const before = games();
  const game = {
    title: 'Blobs',
    repo: { owner: 'open-games', name: 'instance-repo', path: 'games/blobs' },
    daemon: { port: 4011, checkoutPath: '/srv/open-games' },
    repoVisibility: 'public',
  };
  const response = await call(X.creator, 'POST', '/games/import', { ...game, ownerId: X.admin.userId });
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ error: 'import_owner_forbidden' });
  expect(games()).toBe(before);
  expect((await call(X.creator, 'POST', '/games/import', { ...game, ownerId: X.creator.userId })).status).toBe(201);
});
