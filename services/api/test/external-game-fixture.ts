import { randomUUID } from 'node:crypto';

import { schema } from '@ogm/db';

import type { AppDeps } from '../src/app/types.js';
import { createGameRow } from '../src/games/games.js';
import { X } from './admin-fixture.js';

/** A game with the receipt of its import from `upstream`. */
export function importGame(
  deps: AppDeps,
  { slug = 'game', title = 'Imported game', upstream = 'upstream/example', ownerId = X.creator.userId } = {},
) {
  const game = createGameRow(deps.db, {
    ownerId,
    title,
    repoVisibility: 'private',
    repository: { owner: 'alice', name: slug },
  });
  const id = `imp_${randomUUID()}`;
  deps.db
    .insert(schema.gameImports)
    .values({
      id,
      requestedBy: X.admin.userId,
      idempotencyKey: `fixture-${slug}`,
      request: { upstreamUrl: `https://github.com/${upstream}`, slug, title },
      revision: 1,
      view: {
        schemaVersion: 1,
        id,
        revision: 1,
        attempt: 1,
        status: 'complete',
        currentStage: 'complete',
        source: { repository: upstream, id: 123, revision: 'a'.repeat(40) },
        target: { repository: `alice/${slug}`, visibility: 'private', id: 456, revision: 'd'.repeat(40) },
        blockers: [],
        receipts: [],
        gameId: game.id,
        cancelRequested: false,
        updatedAt: '2026-12-15T12:00:00.000Z',
      },
    })
    .run();
  return game;
}
