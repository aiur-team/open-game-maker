import { schema, type Db } from '@ogm/db';
import { and, eq, isNotNull, isNull, ne, sql } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';

const { branches, games, sceneSettings } = schema;

/**
 * Refuses to take a repository for public before its games' owners know what everyone could read then (#4912): the
 * versions that have a git branch and the scenes that are still drafts. Studio-only work isn't in it and stays there.
 */
export function requireUnreleasedNamed(db: Pick<Db, 'select'>, repo: { owner: string; name: string }): void {
  const inRepository = sql`lower(${games.githubOwner} || '/' || ${games.githubRepo}) = ${`${repo.owner}/${repo.name}`.toLowerCase()}`;
  const versions = db
    .select({ game: games.title, ownerId: games.ownerId, version: branches.name, branch: branches.gitRef })
    .from(branches)
    .innerJoin(games, eq(games.id, branches.gameId))
    .where(and(inRepository, isNotNull(branches.gitSha), ne(branches.name, 'main')))
    .all();
  const draftScenes = db
    .select({ game: games.title, ownerId: games.ownerId, scene: sceneSettings.scene, name: sceneSettings.name })
    .from(sceneSettings)
    .innerJoin(games, eq(games.id, sceneSettings.gameId))
    .where(and(inRepository, eq(sceneSettings.inPool, false), isNull(sceneSettings.deletedAt)))
    .all();
  if (versions.length || draftScenes.length)
    throw new HttpError(409, 'unreleased_work_in_repository', 'name these to the games’ owners first', {
      versions,
      draftScenes,
    });
}
