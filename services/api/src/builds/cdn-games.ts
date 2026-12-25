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
 * Whether files of this game may leave this host for the asset CDN. A build goes up only for a listed, released game
 * or a private released one named above. A card's own pictures may go up for any non-test, non-delisted game so the
 * list on prod can show them behind their pass.
 */
export function mayUseCdn(db: Db, gameId: string, files: 'build' | 'card'): boolean {
  const { games } = schema;
  return !!db
    .select({ id: games.id })
    .from(games)
    .where(
      and(
        eq(games.id, gameId),
        files === 'build' ? or(eq(games.visibility, 'listed'), inArray(games.id, privateCdnGames())) : undefined,
        files === 'build' ? eq(games.releaseState, 'released') : undefined,
        eq(games.test, false),
        isNull(games.delistedAt),
      ),
    )
    .get();
}
