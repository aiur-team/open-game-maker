import { describe, expect, it } from 'vitest';
import { schema } from '@ogm/db';
import { createApp, requirePrincipal } from '../src/app/app.js';
import { createGameRow } from '../src/games/games.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const qa: TestUser = {
  kind: 'user',
  userId: 'u-qa',
  displayName: 'QA',
  email: 'qa@example.test',
  platformRole: 'qa',
  capability: 'creator',
};
const owner: TestUser = {
  kind: 'user',
  userId: 'u-owner',
  displayName: 'Owner',
  email: 'owner@example.test',
  platformRole: 'none',
  capability: 'creator',
};

describe('QA read-only access', () => {
  it('allows the read-only catalogue query POST without allowing other catalogue writes', async () => {
    const deps = makeDeps();
    installUsers(deps, [qa]);
    const app = createApp(deps).post('/api/catalog/browser', (c) => {
      requirePrincipal(c, ['user']);
      return c.json({ assets: [] });
    });
    const headers = asUser(qa.userId);

    expect((await app.request('/api/catalog/browser', { method: 'POST', headers })).status).toBe(200);
    expect((await app.request('/api/catalog/browser', { method: 'POST' })).status).toBe(401);
    for (const [method, path] of [
      ['PATCH', '/api/catalog/browser'],
      ['POST', '/api/catalog/browser/other'],
      ['POST', '/api/catalog/assets'],
    ] as const) {
      const response = await app.request(path, { method, headers });
      expect(response.status, `${method} ${path}`).toBe(403);
      expect(await response.json()).toMatchObject({ error: 'qa_read_only' });
    }
  });

  it('lists and opens another owner’s game while refusing mutations', async () => {
    const deps = makeDeps();
    installUsers(deps, [qa, owner]);
    deps.db
      .insert(schema.user)
      .values({
        id: qa.userId,
        name: 'QA',
        email: qa.email,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .run();
    const game = createGameRow(deps.db, {
      ownerId: owner.userId,
      title: 'Private',
      repoVisibility: 'private',
    });
    const { app } = await makeApp(deps);
    const headers = asUser(qa.userId);
    expect(
      (
        await app.request('/api/v1/me/name', {
          method: 'PATCH',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({ name: 'QA Player' }),
        })
      ).status,
    ).toBe(200);
    expect(deps.db.select().from(schema.user).get()?.name).toBe('QA Player');
    const list = await app.request('/api/v1/games', { headers });
    expect(list.status).toBe(200);
    expect(((await list.json()) as { games: { id: string }[] }).games.map((item) => item.id)).toContain(game.id);
    expect((await app.request(`/api/v1/games/${game.id}`, { headers })).status).toBe(200);
    expect((await app.request(`/api/v1/games/${game.id}/releases`, { headers })).status).toBe(200);
    expect((await app.request(`/api/v1/games/${game.id}/publish-checks`, { headers })).status).toBe(200);
    expect((await app.request(`/api/v1/games/${game.id}/builds`, { headers })).status).toBe(200);
    /* Opening a scene or its history starts the shared store from the repository, so neither is a plain read. */
    for (const path of ['main', 'main/history'])
      expect((await app.request(`/api/v1/games/${game.id}/editor/scenes/${path}`, { headers })).status).toBe(403);
    expect((await app.request(`/api/v1/games/${game.id}/branches/main/reapply/build`, { headers })).status).toBe(403);
    expect(deps.db.select().from(schema.sceneHeads).all()).toHaveLength(0);
    expect(deps.db.select().from(schema.sceneRevisions).all()).toHaveLength(0);
    for (const [method, path] of [
      ['PATCH', `/api/v1/games/${game.id}`],
      ['DELETE', `/api/v1/games/${game.id}`],
      ['DELETE', `/api/v1/internal/admin/games/${game.id}/prune-failed`],
      ['POST', `/api/v1/admin/games/${game.id}/delist`],
      ['POST', `/api/v1/games/${game.id}/publish`],
      ['POST', `/api/v1/games/${game.id}/play`],
      ['POST', `/api/v1/games/${game.id}/rollback`],
      ['PUT', `/api/v1/games/${game.id}/access/person@example.test`],
      ['POST', `/api/v1/games/${game.id}/editor/scenes`],
      ['PATCH', `/api/v1/games/${game.id}/editor/scenes/main`],
      ['PUT', `/api/v1/games/${game.id}/editor/scenes/main/check`],
      ['POST', `/api/v1/games/${game.id}/editor/scenes/main/restore`],
      ['PATCH', '/api/v1/admin/settings'],
      ['POST', '/api/v1/jobs'],
      ['POST', '/api/v1/games'],
    ]) {
      expect((await app.request(path!, { method, headers })).status, `${method} ${path}`).toBe(403);
    }
  }, 60_000);
});
