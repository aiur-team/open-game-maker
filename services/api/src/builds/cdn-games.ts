import { loadEnv } from '@ogm/config';
import { schema, type Db } from '@ogm/db';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';

/** Private games whose invited players get them from the asset CDN too: ids in this host's env, never in the repo. */
export function privateCdnGames(): string[] {
  const { OGM_ASSET_CDN_PRIVATE_GAMES: ids = '' } = loadEnv('api', {
    OGM_ASSET_CDN_PRIVATE_GAMES: { kind: 'string', required: false },
  });
  return ids.split(/[\s,]+/u).filter(Boolean);
}

/**
 * Whether files of this game may leave this host for the asset CDN: a listed game, or a private one that is named above.
 * Everything there opens only with a pass for the game. A build needs a released game; a card may show a coming one.
 */
export function mayUseCdn(db: Db, gameId: string, files: 'build' | 'card'): boolean {
  const { games } = schema;
  return !!db
    .select({ id: games.id })
    .from(games)
    .where(
      and(
        eq(games.id, gameId),
        or(eq(games.visibility, 'listed'), inArray(games.id, privateCdnGames())),
        files === 'build' ? eq(games.releaseState, 'released') : undefined,
        eq(games.test, false),
        isNull(games.delistedAt),
      ),
    )
    .get();
}
