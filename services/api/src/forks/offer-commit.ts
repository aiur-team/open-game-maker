import { ROOT_GAME_PATH, type Branch } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, desc, eq, isNotNull } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { getDesignRuntime } from '../design/routes.js';
import { snapshotAt } from '../design/snapshot.js';
import { offerBranch } from '../editor-commits/offers.js';
import { reasonOf } from '../editor-commits/retry.js';
import { versionCommitter } from '../editor-commits/versions.js';
import { editorCommitter } from '../editor-commits/worker.js';
import type { GameRow } from '../games/games.js';
import type { ReleaseRuntime } from '../releases/service.js';
import { ForkError } from './fork-source.js';
import { offersAsCommits } from './offer-switch.js';

const { branches, forkOffers, uncommittedSaves } = schema;

export type OfferCommit = Pick<typeof forkOffers.$inferSelect, 'offeredCommit' | 'broughtAt'>;
const none: OfferCommit = { offeredCommit: null, broughtAt: null };

const ownRepository = ({ githubRepo, githubPath }: GameRow) => githubRepo !== null && githubPath === ROOT_GAME_PATH;

/**
 * Whether git can hold what this copy offers: both have a repository of their own, and the copy's holds what its maker
 * saved. In one that everyone can read, unreleased work stays in the studio.
 */
export const offersInGit = (copy: GameRow, original: GameRow): boolean =>
  offersAsCommits.on &&
  ownRepository(copy) &&
  ownRepository(original) &&
  `${copy.githubOwner}/${copy.githubRepo}`.toLowerCase() !==
    `${original.githubOwner}/${original.githubRepo}`.toLowerCase() &&
  (copy.repoVisibility === 'private' || copy.unreleasedInGit);

/** Whether everyone can read the offer once it is taken, and not before. */
export const becomesPublic = (copy: GameRow, original: GameRow): boolean =>
  offersInGit(copy, original) && original.repoVisibility === 'public' && copy.repoVisibility === 'private';

/** Commits what the maker saved a moment ago. An offer without it would hold less than the maker sees. */
async function commitSaves(deps: AppDeps, { commit }: ReleaseRuntime, copy: GameRow, branch: Branch) {
  const options = { commit, tell: async () => false };
  await editorCommitter(deps, options)(copy.id);
  const waits = deps.db.select().from(uncommittedSaves).where(eq(uncommittedSaves.gameId, copy.id)).get();
  if (branch.name !== 'main') await versionCommitter(deps, options)(branch.id);
  const version = deps.db.select().from(branches).where(eq(branches.id, branch.id)).get()!;
  if (waits || (branch.name !== 'main' && version.gitRev < version.headRev))
    throw new ForkError('offer_saves_waiting', 409);
  return version.gitSha;
}

/** Makes the offer a commit of the copy and brings it to the original; nothing when git can't hold it. */
export async function commitOffer(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  offer: { offerId: string; copy: GameRow; original: GameRow; branch: Branch; fromRev: number; toRev: number },
): Promise<OfferCommit> {
  const { offerId, copy, original, branch, fromRev, toRev } = offer;
  /* Git holds the version as it stands now, not an earlier state of it. */
  if (!offersInGit(copy, original) || toRev !== branch.headRev) return none;
  const from = await commitSaves(deps, runtime, copy, branch);
  const { doc } = await snapshotAt(deps.sqlite, getDesignRuntime(deps).source, branch.id, toRev);
  const waiting = deps.db
    .select()
    .from(forkOffers)
    .where(
      and(
        ...[eq(forkOffers.sourceBranchId, branch.id), eq(forkOffers.targetGameId, original.id)],
        ...[eq(forkOffers.fromRev, fromRev), eq(forkOffers.toRev, toRev)],
        ...[eq(forkOffers.status, 'offered'), isNotNull(forkOffers.offeredCommit)],
      ),
    )
    .orderBy(desc(forkOffers.createdAt), desc(forkOffers.id))
    .get();
  const result = await runtime.commit.execute({
    kind: 'bring_offer',
    ...{ gameId: original.id, copyId: copy.id, offer: offerBranch(offerId), design: JSON.stringify(doc) },
    ...(from === null ? {} : { from }),
    ...(waiting ? { waiting: waiting.offeredCommit! } : {}),
  });
  if (result.ok) return { offeredCommit: result.sha, broughtAt: result.stays ? null : runtime.now().toISOString() };
  if (result.unrelated) return none;
  deps.log({ event: 'offer_commit_failed', gameId: original.id, copyId: copy.id, reason: reasonOf(result) });
  throw new ForkError('offer_not_committed', 409);
}
