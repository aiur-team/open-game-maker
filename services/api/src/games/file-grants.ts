import { homedir } from 'node:os';

import {
  FILE_GRANT_KEY,
  GRANTED_GAMES_SQL,
  hasFileGrants,
  mayUseFileGrants,
  reliesOnFileGrants,
  type GrantedGame,
  type RegisteredGame,
} from '@ogm/asset-cards/host-grants';
import { ROOT_GAME_PATH } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { eq, sql } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';

/*
 * The host can let named files of one private game past the publish checks (#3660). Those files must stay private, so
 * the API remembers for good which games had such grants and keeps every build that may hold granted files unlisted.
 */

const grantedGame = (db: Db, gameId: string) =>
  db.get<GrantedGame | undefined>(sql`${sql.raw(GRANTED_GAMES_SQL)} WHERE g.id = ${gameId}`);

export function recordFileGrants(db: Db, gameId: string): void {
  const row = { key: `${FILE_GRANT_KEY}${gameId}`, value: new Date().toISOString() };
  db.insert(schema.appMeta).values(row).onConflictDoNothing().run();
}

/** Whether the host grants this game files now. The record is written first, so removing the grant never hides it. */
export function noteFileGrants(db: Db, game: RegisteredGame): boolean {
  if (!hasFileGrants(homedir(), game)) return false;
  recordFileGrants(db, game.gameId);
  return true;
}

/**
 * Lets the commit service read the host's file grants for this game now: it must be unlisted, on a private instance, and
 * alone in a private repository. The record comes first, so nothing ever passes on a grant the API could forget.
 */
export function fileGrantFlag({ db, config }: AppDeps, gameId: string): { hostFileGrants?: true } {
  const game = db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  if (!game || game.githubPath !== ROOT_GAME_PATH) return {};
  if (!noteFileGrants(db, { gameId, slug: game.slug, owner: game.githubOwner, name: game.githubRepo })) return {};
  return config.instanceAudience === 'private' && game.visibility === 'private' && game.repoVisibility === 'private'
    ? { hostFileGrants: true }
    : {};
}

/** The same for one build. A build recorded without grants never passes because of one: its record would then lie. */
export function buildGrantFlag(
  deps: AppDeps,
  build: Pick<typeof schema.builds.$inferSelect, 'gameId' | 'releaseNotesJson'>,
): { hostFileGrants?: true } {
  return mayUseFileGrants(build.releaseNotesJson) ? fileGrantFlag(deps, build.gameId) : {};
}

export function hadFileGrants(db: Db, gameId: string): boolean {
  const game = grantedGame(db, gameId);
  return !!game && (!!game.recorded || hasFileGrants(homedir(), game));
}

/** Whether the game has file grants now or serves a build that may hold granted files. */
export function needsFileGrants(db: Db, gameId: string): boolean {
  const game = grantedGame(db, gameId);
  return !!game && reliesOnFileGrants(homedir(), game);
}

export const mayHoldGrantedFiles = (db: Db, gameId: string, releaseNotes: string | null | undefined): boolean =>
  mayUseFileGrants(releaseNotes) && hadFileGrants(db, gameId);

/** A listed game never offers a build that may hold granted files, not even one it published while private. */
export function closedByFileGrants(db: Db, buildId: string): boolean {
  const build = db
    .select({
      gameId: schema.games.id,
      visibility: schema.games.visibility,
      releaseNotes: schema.builds.releaseNotesJson,
    })
    .from(schema.builds)
    .innerJoin(schema.games, eq(schema.games.id, schema.builds.gameId))
    .where(eq(schema.builds.id, buildId))
    .get();
  return build?.visibility === 'listed' && mayHoldGrantedFiles(db, build.gameId, build.releaseNotes);
}
