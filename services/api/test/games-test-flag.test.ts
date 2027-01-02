import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { createGameRow, findVisibleGame, requireGameVisibility } from '../src/games/games.js';
import { NullRepoProvisioner } from '../src/games/repo-provisioner.js';
import { asUser, installUsers, seedAccounts, makeApp, makeDeps, type TestUser } from './helpers.js';

const user = (name: string, platformRole: TestUser['platformRole']): TestUser => ({
  kind: 'user',
  userId: `u-${name}`,
  displayName: name,
  email: `${name}@example.com`,
  platformRole,
  capability: 'creator',
});
const admin = user('admin', 'admin');
const maintainer = user('maintainer', 'maintainer');
const qa = user('qa', 'qa');
// The prod QA creator: a maker the QA tooling added, with no QA marker.
const qaCreator = user('qa-creator', 'none');
const person = user('person', 'none');

async function setup() {
  const deps = makeDeps();
  const users = [admin, maintainer, qa, qaCreator, person];
  installUsers(deps, users);
  seedAccounts(deps, users);
  deps.db
    .update(schema.allowedUsers)
    .set({ addedBy: 'qa' })
    .where(eq(schema.allowedUsers.email, qaCreator.email))
    .run();
  deps.db.insert(schema.qaUsers).values({ email: qa.email }).onConflictDoNothing().run();
  const add = (owner: TestUser, title: string) =>
    createGameRow(deps.db, { ownerId: owner.userId, title, repoVisibility: 'private' });
  const games = { qa: add(qa, 'Marked'), review: add(qaCreator, 'QA Review'), real: add(person, 'Real') };
  const { app } = await makeApp(deps);
  const titles = async (viewer: TestUser, path: string) => {
    const response = await app.request(`/api/v1${path}`, { headers: asUser(viewer.userId) });
    expect(response.status).toBe(200);
    return ((await response.json()) as { games: { title: string }[] }).games.map((game) => game.title).sort();
  };
  return { app, deps, games, titles };
}

describe('test games', () => {
  it('flags a game a QA account creates, and no one else’s', async () => {
    const { games } = await setup();
    expect([games.qa.test, games.review.test, games.real.test]).toEqual([true, true, false]);
  });

  it('lets the QA maker create both viewport games despite a daily cap of one', async () => {
    const { app, deps } = await setup();
    deps.config.testerNewGamesPerDay = 1;
    const provisioner = new NullRepoProvisioner();
    deps.registry.repoProvisioner = provisioner;
    const create = (owner: TestUser, title: string) =>
      app.request('/api/v1/games', {
        method: 'POST',
        headers: { ...asUser(owner.userId), 'content-type': 'application/json' },
        body: JSON.stringify({ title, repoVisibility: 'private' }),
      });
    try {
      expect((await create(qaCreator, 'Portrait')).status).toBe(201);
      expect((await create(qaCreator, 'Landscape')).status).toBe(201);
      expect((await create(person, 'Second real game')).status).toBe(402);
      const games = deps.db.select().from(schema.games).where(eq(schema.games.ownerId, qaCreator.userId)).all();
      expect(games.map((game) => game.test)).toEqual([true, true, true]);
      expect(provisioner.calls).toHaveLength(2);
    } finally {
      deps.sqlite.close();
    }
  });

  it('keeps them out of every list an admin or maintainer reads', async () => {
    const { titles } = await setup();
    for (const viewer of [admin, maintainer]) expect(await titles(viewer, '/games')).toEqual(['Real']);
    expect(await titles(admin, '/admin/games')).toEqual(['Real']);
    expect(await titles(admin, '/me/review-games')).toEqual(['Real']);
  });

  it('keeps their builds out of the admin builds table', async () => {
    const { app, deps, games } = await setup();
    for (const game of [games.review, games.real])
      deps.sqlite
        .prepare(
          `INSERT INTO jobs (id, game_id, branch_id, creator_id, kind, complexity, state, start, slot, plan,
             reservation, hard_cap_micro_usd, usage_micro_usd, created_at, updated_at)
           VALUES (?, ?, 'main', ?, 'feature', 3, 'done', 'now', 'edit', '{}', '{}', 1, 0, 't', 't')`,
        )
        .run(`j-${game.id}`, game.id, game.ownerId);
    const response = await app.request('/api/v1/admin/builds', { headers: asUser(admin.userId) });
    const { builds } = (await response.json()) as { builds: { game: { title: string } }[] };
    expect(builds.map((build) => build.game.title)).toEqual(['Real']);
  });

  it('hides them even from an account given access', async () => {
    const { deps, games, titles } = await setup();
    deps.db.insert(schema.gameEarlyAccess).values({ gameId: games.review.id, userId: person.userId }).run();
    expect(await titles(person, '/games')).toEqual(['Real']);
  });

  it('keeps them listed for QA and their owner', async () => {
    const { titles } = await setup();
    expect(await titles(qa, '/games')).toEqual(['Marked', 'QA Review', 'Real']);
    expect(await titles(qaCreator, '/games')).toEqual(['QA Review']);
  });

  it('refuses direct id and play links for non-admins even with a grant or a listed test game', async () => {
    const { app, deps, games } = await setup();
    deps.db.insert(schema.gameEarlyAccess).values({ gameId: games.review.id, userId: person.userId }).run();
    const actor = { userId: person.userId, platformRole: 'none', capability: 'creator' } as const;
    expect(() => findVisibleGame(deps.db, games.review.id, actor)).toThrow('game_not_found');
    deps.db.delete(schema.gameEarlyAccess).where(eq(schema.gameEarlyAccess.gameId, games.review.id)).run();
    deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, games.review.id)).run();
    const game = { ...games.review, visibility: 'listed' } as const;
    expect(() => findVisibleGame(deps.db, game.id, actor)).toThrow('game_not_found');
    expect(() => requireGameVisibility(deps.db, game, actor)).toThrow('game_not_found');
    const headers = asUser(person.userId);
    for (const path of [`/games/${game.id}`, `/games/resolve/${game.id}`, `/games/resolve/${game.slug}`]) {
      const response = await app.request(`/api/v1${path}`, { headers });
      expect(response.status).toBe(404);
    }
    expect((await app.request(`/api/v1/games/${game.id}/play`, { method: 'POST', headers })).status).toBe(404);
    deps.db.update(schema.games).set({ releaseState: 'coming_soon' }).where(eq(schema.games.id, game.id)).run();
    expect((await app.request(`/api/v1/games/resolve/${game.slug}`)).status).toBe(404);
  });

  it('still opens one by id for an admin debugging it', async () => {
    const { deps, games } = await setup();
    const actor = { userId: admin.userId, platformRole: 'admin', capability: 'creator' } as const;
    expect(findVisibleGame(deps.db, games.review.id, actor).id).toBe(games.review.id);
  });
});
