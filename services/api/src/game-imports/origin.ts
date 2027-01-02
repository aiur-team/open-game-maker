import { schema, type Db } from '@ogm/db';
import { and, eq, isNull, sql } from 'drizzle-orm';

import type { GameRow } from '../games/games.js';

const PREFIX = 'game-imported-from:';
const keyOf = (gameId: string) => `${PREFIX}${gameId}`;

/** Keeps which public repository a game is a copy of, so a create that stopped goes on as the same import. */
export function recordImport(db: Db, gameId: string, repository: string): void {
  db.insert(schema.appMeta)
    .values({ key: keyOf(gameId), value: repository })
    .run();
}

/** The `owner/name` on GitHub this game was copied from, when it was imported by name. */
export function importedFrom(db: Db, gameId: string): string | undefined {
  return db
    .select({ value: schema.appMeta.value })
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, keyOf(gameId)))
    .get()?.value;
}

/** The copy of this repository that this person already has. */
export function importedCopy(db: Db, ownerId: string, repository: string): GameRow | undefined {
  return db
    .select({ game: schema.games })
    .from(schema.appMeta)
    .innerJoin(schema.games, sql`${schema.appMeta.key} = ${PREFIX} || ${schema.games.id}`)
    .where(
      and(eq(schema.appMeta.value, repository), eq(schema.games.ownerId, ownerId), isNull(schema.games.delistedAt)),
    )
    .get()?.game;
}
