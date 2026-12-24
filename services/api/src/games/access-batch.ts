import { schema, type Db } from '@ogm/db';
import { eq, sql } from 'drizzle-orm';

import { memberGames } from './member-games.js';

/** Read the current viewer's access once per request, rather than querying SQLite for every game card. */
export function gameAccesses(db: Db, userId: string): Map<string, 'hide' | 'play' | 'edit'> {
  const rows = db
    .select({ gameId: schema.gameAccess.gameId, access: schema.gameAccess.access })
    .from(schema.gameAccess)
    .innerJoin(schema.user, sql`lower(${schema.user.email}) = ${schema.gameAccess.email}`)
    .where(eq(schema.user.id, userId))
    .all();
  return new Map(rows.map(({ gameId, access }) => [gameId, access]));
}

export function playGrants(db: Db, userId: string): Set<string> {
  const grants = db
    .select({ gameId: schema.gameGrants.gameId })
    .from(schema.gameGrants)
    .where(eq(schema.gameGrants.userId, userId))
    .all();
  const early = db
    .select({ gameId: schema.gameEarlyAccess.gameId })
    .from(schema.gameEarlyAccess)
    .where(eq(schema.gameEarlyAccess.userId, userId))
    .all();
  return new Set([...grants, ...early].map(({ gameId }) => gameId).concat(memberGames()));
}
