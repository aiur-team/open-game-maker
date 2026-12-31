import { gameBuildPath, readShortCode } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { asc, eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { derivedShortCode } from './codes.js';

/**
 * The build of this game that a code names. The code comes from the build's id, so every build has one, also those from
 * before. Of two builds with the same code it names the older one; the newer has only its long link.
 */
export function buildOfCode(deps: AppDeps, gameId: string, typed: string): string | undefined {
  const code = readShortCode(typed);
  if (!code) return undefined;
  return deps.db
    .select({ id: schema.builds.id })
    .from(schema.builds)
    .where(eq(schema.builds.gameId, gameId))
    .orderBy(asc(schema.builds.createdAt), asc(schema.builds.id))
    .all()
    .find(({ id }) => derivedShortCode(id) === code)?.id;
}

/** `/<game>/build/<code>`, or nothing for a build that no short link opens. */
export function buildPath(
  deps: AppDeps,
  game: { id: string; slug: string | null },
  buildId: string,
): string | undefined {
  const code = derivedShortCode(buildId);
  return game.slug && buildOfCode(deps, game.id, code) === buildId ? gameBuildPath(game.slug, code) : undefined;
}
