import { randomUUID } from 'node:crypto';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';

import { createGameRow } from '../src/games/games.js';
import { X, seededApp } from './admin-fixture.js';
import { asUser } from './helpers.js';

const sourceRevision = '1'.repeat(40);

afterEach(() => vi.unstubAllGlobals());

it('returns an imported game’s recorded source only to its editors', async () => {
  const { app, deps } = await seededApp();
  /* The owner may read a private original, so the name is there. */
  deps.config.instanceOwnerId = X.creator.userId;
  const game = createGameRow(deps.db, {
    ownerId: X.creator.userId,
    title: 'Imported game',
    repoVisibility: 'private',
    repository: { owner: 'its-everdred', name: 'imported-game' },
  });
  deps.db
    .update(schema.games)
    .set({ repoUrl: 'https://github.com/its-everdred/imported-game', githubPath: '' })
    .where(eq(schema.games.id, game.id))
    .run();
  const id = `imp_${randomUUID()}`;
  const view = {
    schemaVersion: 1,
    id,
    revision: 1,
    attempt: 1,
    status: 'complete',
    currentStage: 'complete',
    source: { repository: 'upstream/example', id: 123, revision: sourceRevision },
    target: { repository: 'its-everdred/imported-game', visibility: 'private', id: 456, revision: '2'.repeat(40) },
    blockers: [],
    receipts: [],
    gameId: game.id,
    cancelRequested: false,
    updatedAt: '2026-12-15T12:00:00.000Z',
  };
  deps.db
    .insert(schema.gameImports)
    .values({
      id,
      requestedBy: X.admin.userId,
      idempotencyKey: 'source-fixture',
      request: { upstreamUrl: 'https://github.com/upstream/example', slug: 'imported-game', title: game.title },
      revision: 1,
      view,
    })
    .run();

  const path = `/api/v1/games/${game.id}/external-source`;
  const ownerResponse = await app.request(path, { headers: asUser(X.creator.userId) });
  expect(ownerResponse.status).toBe(200);
  expect(ownerResponse.headers.get('cache-control')).toBe('private, no-store');
  expect(await ownerResponse.json()).toMatchObject({
    imported: true,
    title: 'Imported game',
    fork: 'its-everdred/imported-game',
    upstream: 'upstream/example',
    importedRevision: sourceRevision,
    updateStatus: 'unknown',
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ status: 'unknown' })),
  );
  const check = await app.request(`/api/v1/games/${game.id}/upstream-update`, {
    headers: asUser(X.creator.userId),
  });
  expect(check.status).toBe(200);
  expect(await check.json()).toEqual({ status: 'unknown' });

  expect((await app.request(path, { headers: asUser(X.player.userId) })).status).toBe(404);
  expect((await app.request(path)).status).toBe(401);
});

it('does not treat a native game as an import', async () => {
  const { app, deps } = await seededApp();
  const game = createGameRow(deps.db, { ownerId: X.creator.userId, title: 'Native', repoVisibility: 'private' });
  const response = await app.request(`/api/v1/games/${game.id}/external-source`, {
    headers: asUser(X.creator.userId),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ imported: false });
});
