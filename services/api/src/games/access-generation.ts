import { and, eq, sql } from 'drizzle-orm';
import type { Context } from 'hono';
import { schema } from '@ogm/db';

import type { ApiBindings } from '../app/types.js';
import { sign } from '../artifacts/asset-token.js';
import { artifactEpoch } from '../artifacts/session-grants.js';
import type { GameRow } from './games.js';

/**
 * Names this stretch of the caller's access to a game (#4799). It is another value after every change of their rights or
 * their session, also when what was taken away is given back. It opens nothing and says nothing about who asks. Undefined
 * without a session here, as for a request that prod passes on: then nothing can tell a new sign-in.
 */
export function accessGeneration(c: Context<ApiBindings>, game: GameRow): string | undefined {
  const { db, config } = c.get('deps');
  const principal = c.get('principal');
  const session = c.get('sessionId');
  if (principal.kind !== 'user' || !session) return undefined;
  /* A studio copies this row and the next from prod without a new epoch. */
  const access = db
    .select({ access: schema.gameAccess.access, updatedAt: schema.gameAccess.updatedAt })
    .from(schema.gameAccess)
    .innerJoin(schema.user, sql`lower(${schema.user.email}) = ${schema.gameAccess.email}`)
    .where(and(eq(schema.gameAccess.gameId, game.id), eq(schema.user.id, principal.userId)))
    .get();
  const further = db
    .select({ addedAt: schema.gameOwners.addedAt })
    .from(schema.gameOwners)
    .where(and(eq(schema.gameOwners.gameId, game.id), eq(schema.gameOwners.userId, principal.userId)))
    .get();
  const rights = [
    session,
    principal.userId,
    principal.capability,
    principal.platformRole,
    game.id,
    game.ownerId,
    access?.access,
    access?.updatedAt,
    artifactEpoch(db, 'user', principal.userId),
    artifactEpoch(db, 'game', game.id),
    ...(further ? [further.addedAt] : []),
  ];
  return sign(config.jobTokenSecret, 'access-generation-v1', JSON.stringify(rights));
}
