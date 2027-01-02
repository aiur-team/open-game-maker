import { schema, type Db } from '@ogm/db';
import { and, eq, isNotNull, isNull, ne, notExists, or, sql, type SQL } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';

const { branches, forkOffers, games, mergePlans, sceneSettings } = schema;

/** The versions of the games in `scope` that have a git branch. */
export const versionsInGit = (db: Pick<Db, 'select'>, scope: SQL) =>
  db
    .select({ game: games.title, ownerId: games.ownerId, version: branches.name, branch: branches.gitRef })
    .from(branches)
    .innerJoin(games, eq(games.id, branches.gameId))
    .where(and(scope, isNotNull(branches.gitSha), ne(branches.name, 'main')))
    .all();

/**
 * Refuses to take a repository for public before its games' owners know what everyone could read then (#4912): the
 * versions that have a git branch, the scenes that are still drafts and the offers that aren't in Main yet. Studio-only work isn't in it and stays there.
 */
export function requireUnreleasedNamed(db: Pick<Db, 'select'>, repo: { owner: string; name: string }): void {
  const inRepository = sql`lower(${games.githubOwner} || '/' || ${games.githubRepo}) = ${`${repo.owner}/${repo.name}`.toLowerCase()}`;
  const versions = versionsInGit(db, inRepository);
  const draftScenes = db
    .select({ game: games.title, ownerId: games.ownerId, scene: sceneSettings.scene, name: sceneSettings.name })
    .from(sceneSettings)
    .innerJoin(games, eq(games.id, sceneSettings.gameId))
    .where(and(inRepository, eq(sceneSettings.inPool, false), isNull(sceneSettings.deletedAt)))
    .all();
  const onMain = db
    .select({ id: mergePlans.id })
    .from(mergePlans)
    .where(
      and(
        eq(mergePlans.sourceBranchId, forkOffers.targetBranchId),
        isNull(mergePlans.rolledBackTxId),
        sql`${mergePlans.planJson} ->> '$.carries.onMain' IS NOT NULL`,
      ),
    );
  /* The original has one from when it was brought there, the copy from when it was sent. */
  const offers = db
    .select({ game: games.title, ownerId: games.ownerId, offer: forkOffers.title, id: forkOffers.id })
    .from(forkOffers)
    .innerJoin(
      games,
      or(
        and(eq(games.id, forkOffers.targetGameId), isNotNull(forkOffers.broughtAt)),
        eq(games.id, forkOffers.sourceGameId),
      ),
    )
    .where(
      and(...[inRepository, isNotNull(forkOffers.offeredCommit), ne(forkOffers.status, 'declined')], notExists(onMain)),
    )
    .all();
  if (versions.length || draftScenes.length || offers.length)
    throw new HttpError(409, 'unreleased_work_in_repository', 'name these to the games’ owners first', {
      versions,
      draftScenes,
      offers,
    });
}
