import { schema, type Db } from '@ogm/db';
import { and, eq, isNotNull, isNull, ne, notExists, or, sql, type SQL } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';

const { branches, forkOffers, games, mergePlans, sceneSettings } = schema;

/** What the repositories of the games in `scope` hold that is not released: versions, draft scenes and offers. */
export function unreleasedInRepository(db: Pick<Db, 'select'>, scope: SQL) {
  const version = { version: branches.name, branch: branches.gitRef, status: branches.status };
  const versions = db
    .select({ game: games.title, ownerId: games.ownerId, ...version })
    .from(branches)
    .innerJoin(games, eq(games.id, branches.gameId))
    .where(and(scope, isNotNull(branches.gitSha), ne(branches.name, 'main')))
    .all();
  const draftScenes = db
    .select({ game: games.title, ownerId: games.ownerId, scene: sceneSettings.scene, name: sceneSettings.name })
    .from(sceneSettings)
    .innerJoin(games, eq(games.id, sceneSettings.gameId))
    .where(and(scope, eq(sceneSettings.inPool, false), isNull(sceneSettings.deletedAt)))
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
        /* A takeover is only in the copy, which is its target (#4996). */
        and(eq(games.id, forkOffers.sourceGameId), eq(games.forkedFromGameId, forkOffers.targetGameId)),
      ),
    )
    .where(and(...[scope, isNotNull(forkOffers.offeredCommit), ne(forkOffers.status, 'declined')], notExists(onMain)))
    .all();
  return { versions, draftScenes, offers };
}

/**
 * Refuses to take a repository for public before its games' owners know what everyone could read then (#4912): the
 * versions that have a git branch, the scenes that are still drafts and the offers that aren't in Main yet. Studio-only work isn't in it and stays there.
 */
export function requireUnreleasedNamed(db: Pick<Db, 'select'>, repo: { owner: string; name: string }): void {
  const inRepository = sql`lower(${games.githubOwner} || '/' || ${games.githubRepo}) = ${`${repo.owner}/${repo.name}`.toLowerCase()}`;
  const { versions, draftScenes, offers } = unreleasedInRepository(db, inRepository);
  if (versions.length || draftScenes.length || offers.length)
    throw new HttpError(409, 'unreleased_work_in_repository', 'name these to the games’ owners first', {
      versions,
      draftScenes,
      offers,
    });
}
