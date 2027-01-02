import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { recordImport as recordImportByName } from '../src/game-imports/origin.js';
import { createGameRow } from '../src/games/games.js';
import { X, seededApp } from './admin-fixture.js';
import { asUser } from './helpers.js';

type Deps = Awaited<ReturnType<typeof seededApp>>['deps'];

function repoGame(deps: Deps, name: string) {
  const game = createGameRow(deps.db, {
    ownerId: X.creator.userId,
    title: name,
    repoVisibility: 'private',
    repository: { owner: 'its-everdred', name },
  });
  deps.db
    .update(schema.games)
    .set({ githubPath: '', repoUrl: `https://github.com/its-everdred/${name}` })
    .where(eq(schema.games.id, game.id))
    .run();
  return game;
}

function recordImport(deps: Deps, gameId: string, name: string) {
  const id = `imp_${randomUUID()}`;
  deps.db
    .insert(schema.gameImports)
    .values({
      id,
      requestedBy: X.admin.userId,
      idempotencyKey: id,
      request: { upstreamUrl: 'https://github.com/upstream/example', slug: name, title: name },
      revision: 1,
      view: {
        schemaVersion: 1,
        id,
        revision: 1,
        attempt: 1,
        status: 'complete',
        currentStage: 'complete',
        source: { repository: 'upstream/example', id: 123, revision: '1'.repeat(40) },
        target: { repository: `its-everdred/${name}`, visibility: 'private', id: 456, revision: '2'.repeat(40) },
        blockers: [],
        receipts: [],
        gameId,
        cancelRequested: false,
        updatedAt: '2026-12-15T12:00:00.000Z',
      },
    })
    .run();
}

function attachCheckout(deps: Deps, slug: string, name: string, recipe: boolean, port: number) {
  const checkout = testTempDir('imported-tag-');
  if (recipe) writeFileSync(join(checkout, 'ogm.import-recipe.json'), '{}');
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug,
      repo: `its-everdred/${name}`,
      checkoutPath: checkout,
      unit: 'fixture',
      envFile: '/fixture',
      port,
      status: 'stopped',
      createdAt: '2026-12-15T12:00:00.000Z',
    })
    .run();
}

// The library has no separate supported-games list (#3403): an imported game is an ordinary card whose list entry
// says it was imported, so the card can carry its Imported tag.
it('flags imported games in the library list and leaves native games unflagged', async () => {
  const { app, deps } = await seededApp();
  const recorded = repoGame(deps, 'recorded-import');
  recordImport(deps, recorded.id, 'recorded-import');
  const committed = repoGame(deps, 'committed-import');
  attachCheckout(deps, committed.slug!, 'committed-import', true, 34567);
  const named = repoGame(deps, 'named-import');
  recordImportByName(deps.db, named.id, 'someone/named-import');
  const native = repoGame(deps, 'native-game');
  attachCheckout(deps, native.slug!, 'native-game', false, 34568);

  const response = await app.request('/api/v1/games', { headers: asUser(X.creator.userId) });
  expect(response.status).toBe(200);
  const { games } = (await response.json()) as { games: { id: string; imported: boolean }[] };
  const imported = new Map(games.map((game) => [game.id, game.imported]));
  expect(imported.get(recorded.id)).toBe(true);
  expect(imported.get(committed.id)).toBe(true);
  expect(imported.get(named.id)).toBe(true);
  expect(imported.get(native.id)).toBe(false);
});
