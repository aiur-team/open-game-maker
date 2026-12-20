import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { asUser, installUsers, makeApp } from './helpers.js';
import { createApp } from '../src/app/app.js';
import routes from '../src/artifacts/routes.js';
import { publish } from '../src/releases/service.js';
import { ids, insertBuild, setup } from './release-fixtures.js';

it('refuses ordinary viewers a published test build even if it is listed', async () => {
  const { deps, source, runtime } = setup();
  const player = 'u_00000000-0000-4000-8000-000000000088';
  installUsers(deps, [
    {
      kind: 'user',
      userId: player,
      displayName: 'Player',
      email: 'player@example.test',
      platformRole: 'none',
      capability: 'player',
    },
  ]);
  const buildId = insertBuild(deps, source);
  const app = createApp(deps);
  app.route('/api/v1/artifacts', routes);
  deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
  expect((await publish(deps, runtime, { gameId: ids.game, buildId, actor: ids.user })).buildId).toBe(buildId);
  const access = (userId: string) =>
    app.request('/api/v1/artifacts/access', {
      method: 'POST',
      headers: { ...asUser(userId), 'content-type': 'application/json' },
      body: JSON.stringify({ gameId: ids.game, buildId }),
    });
  const publicAccess = () =>
    app.request('/api/v1/artifacts/authorize', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gameId: ids.game, buildId }),
    });
  expect((await access(player)).status).toBe(200);
  expect(await (await publicAccess()).json()).toMatchObject({ allowed: true });
  deps.db.update(schema.games).set({ test: true }).where(eq(schema.games.id, ids.game)).run();
  expect((await access(player)).status).toBe(404);
  expect(await (await publicAccess()).json()).toMatchObject({ allowed: false });
  expect((await access(ids.user)).status).toBe(200);
});

it('refuses public card artwork for a test game and preserves the owner view', async () => {
  const { deps, source } = setup();
  const build = insertBuild(deps, source);
  const directory = join(deps.config.gamesRoot, ids.game, build, 'media');
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'thumbnail.png'), 'art');
  deps.db.update(schema.branches).set({ latestBuildId: build }).where(eq(schema.branches.id, ids.main)).run();
  deps.db
    .update(schema.games)
    .set({ visibility: 'listed', releaseState: 'coming_soon' })
    .where(eq(schema.games.id, ids.game))
    .run();
  const { app } = await makeApp(deps);
  const list = await app.request('/api/v1/games', { headers: asUser(ids.user) });
  const { games } = (await list.json()) as { games: { coverUrl: string }[] };
  const url = games[0]!.coverUrl;
  expect((await app.request(url)).status).toBe(200);
  deps.db.update(schema.games).set({ test: true }).where(eq(schema.games.id, ids.game)).run();
  expect((await app.request(url)).status).toBe(404);
  expect((await app.request(url, { headers: asUser(ids.user) })).status).toBe(200);
});
