import { projectImportRunView } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { sql } from 'drizzle-orm';

import { prepared } from '../app/prepared.js';
import type { GameRow } from '../games/games.js';
import { committedImportSource } from './checkout.js';

const importsQuery = prepared((db: Db) =>
  db
    .select({ view: schema.gameImports.view })
    .from(schema.gameImports)
    .where(sql`json_extract(${schema.gameImports.view}, '$.gameId') = ${sql.placeholder('gameId')}`)
    .prepare(),
);

/** An import receipt is tied to both the game and its registered repository. */
export function recordedSource(db: Db, game: GameRow) {
  if (!game.githubOwner || !game.githubRepo) return undefined;
  const repository = `${game.githubOwner}/${game.githubRepo}`.toLowerCase();
  const matches = importsQuery(db)
    .all({ gameId: game.id })
    .map(({ view }) => projectImportRunView(view))
    .filter((run) => run.target.repository.toLowerCase() === repository && run.source.revision !== undefined);
  if (matches.length !== 1) return undefined;
  const run = matches[0]!;
  return {
    imported: true as const,
    title: game.title,
    fork: run.target.repository,
    upstream: run.source.repository,
    importedRevision: run.source.revision!,
    sourceId: run.source.id,
    targetId: run.target.id,
    verified: true,
    updateStatus: 'unknown' as const,
  };
}

export async function externalSource(db: Db, game: GameRow) {
  const recorded = recordedSource(db, game);
  if (recorded) return recorded;
  const committed = await committedImportSource(db, game);
  if (!committed || !game.githubOwner || !game.githubRepo) return undefined;
  return {
    imported: true as const,
    title: game.title,
    fork: `${game.githubOwner}/${game.githubRepo}`,
    upstream: committed.upstream,
    importedRevision: committed.revision,
    sourceId: undefined,
    targetId: undefined,
    verified: false,
    updateStatus: 'unknown' as const,
  };
}
