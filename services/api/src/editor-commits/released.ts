import { schema, type Db } from '@ogm/db';
import { and, eq, max } from 'drizzle-orm';

import { inOwnPool, savedSceneSettings } from '../scenes/settings.js';
import type { WaitingSave } from './waiting.js';

const { builds, releases } = schema;
type Game = typeof schema.games.$inferSelect;

/**
 * Tells what players may already have from what only the game's makers know (#4912). Unreleased work stays out of a
 * repository that everyone can read, until a build made after the save is released or the owner lets it go in.
 */
export function byRelease(db: Db, game: Game, saves: readonly WaitingSave[]) {
  const row = db
    .select({ builtAt: max(builds.createdAt) })
    .from(releases)
    .innerJoin(builds, eq(builds.id, releases.buildId))
    .where(and(eq(releases.gameId, game.id), eq(releases.kind, 'publish')))
    .get();
  const builtAt = row?.builtAt ?? '';
  const isReady = ({ kind, id, savedAt }: WaitingSave): boolean => {
    if (game.unreleasedInGit) return true;
    const settings = kind === 'scene' ? savedSceneSettings(db, game.id, id) : undefined;
    return savedAt < builtAt && (settings === undefined || settings.deleted || inOwnPool(settings));
  };
  return { ready: saves.filter(isReady), unreleased: saves.filter((save) => !isReady(save)) };
}
