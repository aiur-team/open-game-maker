import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { ensureMainBranch } from '../../src/design/store.js';
import { decideScene } from '../../src/scenes/settings.js';
import { seededApp, X } from '../admin-fixture.js';
import { INTERNAL_TOKEN } from '../helpers.js';

it('names the unreleased work in a repository before the studio takes it for public', async () => {
  const { app, deps } = await seededApp();
  const register = async (more: object) => {
    const response = await app.request('/internal/operator/games', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ogm-internal': INTERNAL_TOKEN },
      body: JSON.stringify({
        ...{ slug: 'lantern', title: 'Lantern', ownerId: X.owner.userId, visibility: 'private' },
        repo: { owner: 'example', name: 'lantern', path: '' },
        daemon: { port: 4021, checkoutPath: '/srv/lantern' },
        ...more,
      }),
    });
    return { status: response.status, body: (await response.json()) as object };
  };
  expect((await register({ repoVisibility: 'private' })).status).toBe(201);
  const game = deps.db.select().from(schema.games).where(eq(schema.games.slug, 'lantern')).get()!;
  const main = ensureMainBranch(deps.sqlite, game.id);
  const version = (id: string, name: string, gitSha: string | null) =>
    deps.db
      .insert(schema.branches)
      .values({
        ...{ id, gameId: game.id, name, gitRef: `branch/${id}`, gitSha, forkParentBranchId: main.id },
        ...{ status: 'active' as const, createdBy: X.owner.userId, createdAt: game.createdAt },
      })
      .run();
  version('b_1', 'Secret boss', 'a'.repeat(40));
  version('b_2', 'Only in the studio', null);
  decideScene(deps.db, game.id, 'scene-1', { name: 'Unfinished cave', inPool: false });
  decideScene(deps.db, game.id, 'scene-2', { name: 'Harbour', inPool: true });

  const refused = await register({ repoVisibility: 'public' });
  expect(refused).toMatchObject({
    status: 409,
    body: {
      error: 'unreleased_work_in_repository',
      details: {
        versions: [{ game: 'Lantern', ownerId: X.owner.userId, version: 'Secret boss', branch: 'branch/b_1' }],
        draftScenes: [{ game: 'Lantern', scene: 'scene-1', name: 'Unfinished cave' }],
      },
    },
  });
  const visibility = () =>
    deps.db.select().from(schema.games).where(eq(schema.games.id, game.id)).get()!.repoVisibility;
  expect(visibility()).toBe('private');
  expect((await register({ repoVisibility: 'public', unreleasedNamed: true })).status).toBe(200);
  expect(visibility()).toBe('public');
});
