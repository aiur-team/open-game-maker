import { ROOT_GAME_PATH, type Branch, type OfferContents } from '@ogm/contracts';
import { schema } from '@ogm/db';
import type { Actor } from '@ogm/policy';
import { and, desc, eq, isNotNull } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { forkGitShaFor } from '../branches/fork-sha.js';
import { landedOffers } from '../branches/merged-versions.js';
import { getBranch } from '../branches/service.js';
import { getDesignRuntime } from '../design/routes.js';
import { snapshotAt } from '../design/snapshot.js';
import { offerBranch } from '../editor-commits/offers.js';
import { reasonOf } from '../editor-commits/retry.js';
import { versionCommitter } from '../editor-commits/versions.js';
import { editorCommitter } from '../editor-commits/worker.js';
import { findVisibleGame, type GameRow } from '../games/games.js';
import type { ReleaseRuntime } from '../releases/service.js';
import { ForkError } from './fork-source.js';
import { offersAsCommits } from './offer-switch.js';
import { mayOfferChange } from './permissions.js';
import { mergeRefusal, planCommittedOffer } from './taken-commit.js';

const { branches, forkOffers, uncommittedSaves } = schema;

export type OfferCommit = Pick<typeof forkOffers.$inferSelect, 'offeredCommit' | 'broughtAt' | 'contents'>;
export const notInGit: OfferCommit = { offeredCommit: null, broughtAt: null, contents: null };

const ownRepository = ({ githubRepo, githubPath }: GameRow) => githubRepo !== null && githubPath === ROOT_GAME_PATH;

/** Whether offers to this game can be commits: it has a repository of its own. */
export const takesCommits = (game: GameRow): boolean => offersAsCommits.on && ownRepository(game);

/** Whether git can bring something of one game into the other. */
export const betweenRepositories = (copy: GameRow, original: GameRow): boolean =>
  offersAsCommits.on &&
  ownRepository(copy) &&
  ownRepository(original) &&
  `${copy.githubOwner}/${copy.githubRepo}`.toLowerCase() !==
    `${original.githubOwner}/${original.githubRepo}`.toLowerCase();

/**
 * Whether git can hold what this copy offers: both have a repository of their own, and the copy's holds what its maker
 * saved. In one that everyone can read, unreleased work stays in the studio.
 */
export const offersInGit = (copy: GameRow, original: GameRow): boolean =>
  betweenRepositories(copy, original) && (copy.repoVisibility === 'private' || copy.unreleasedInGit);

/** Whether an offer of this copy's Main holds its code. Only git knows whether the two share a commit; unsure is no. */
export async function codeTravels(
  deps: AppDeps,
  commit: ReleaseRuntime['commit'],
  copy: GameRow,
  original: GameRow,
): Promise<boolean> {
  if (!offersInGit(copy, original)) return false;
  try {
    const main = getBranch(deps.sqlite, copy.id, 'main');
    const { doc } = await snapshotAt(deps.sqlite, getDesignRuntime(deps).source, main.id, main.headRev);
    const names = { gameId: original.id, copyId: copy.id };
    return (await commit.execute({ kind: 'read_offer', ...names, design: JSON.stringify(doc) })).ok;
  } catch (error) {
    const reason = error instanceof Error ? error.name : 'unknown';
    deps.log({ event: 'offer_read_failed', gameId: original.id, copyId: copy.id, reason });
    return false;
  }
}

/** Whether everyone can read the offer once it is taken, and not before. */
export const becomesPublic = (copy: GameRow, original: GameRow): boolean =>
  offersInGit(copy, original) && original.repoVisibility === 'public' && copy.repoVisibility === 'private';

/** Commits what the maker saved a moment ago. An offer without it would hold less than the maker sees. */
async function commitSaves(deps: AppDeps, { commit }: ReleaseRuntime, copy: GameRow, branch: Branch) {
  const options = { commit, tell: async () => false };
  await editorCommitter(deps, options)(copy.id);
  const waits =
    deps.db.select().from(uncommittedSaves).where(eq(uncommittedSaves.gameId, copy.id)).get() ??
    /* What it took over and merged is in Main here, and its code not yet in git. */
    (branch.name === 'main' ? landedOffers(deps.sqlite, copy.id).find((landed) => landed.waits) : undefined);
  if (branch.name !== 'main') await versionCommitter(deps, options)(branch.id);
  const version = deps.db.select().from(branches).where(eq(branches.id, branch.id)).get()!;
  if (waits || (branch.name !== 'main' && version.gitRev < version.headRev))
    throw new ForkError('offer_saves_waiting', 409);
  return version.gitSha;
}

/** What the two games gave each other so far, the newest first: offers that were taken, and releases taken over. */
export function exchanged(deps: AppDeps, copy: GameRow, original: GameRow) {
  const between = (source: GameRow, target: GameRow) =>
    deps.db
      .select({ sha: forkOffers.offeredCommit })
      .from(forkOffers)
      .where(
        and(
          ...[eq(forkOffers.sourceGameId, source.id), eq(forkOffers.targetGameId, target.id)],
          ...[eq(forkOffers.status, 'taken'), isNotNull(forkOffers.offeredCommit)],
        ),
      )
      .orderBy(desc(forkOffers.decidedAt), desc(forkOffers.id))
      .limit(20)
      .all()
      .map(({ sha }) => sha!);
  const [taken, takeovers] = [between(copy, original), between(original, copy)];
  return { ...(taken.length ? { taken } : {}), ...(takeovers.length ? { takeovers } : {}) };
}

/** What a copy offers now, as the commit service is asked for it. */
async function offeredState(deps: AppDeps, runtime: ReleaseRuntime, copy: GameRow, original: GameRow, branch: Branch) {
  const from = await commitSaves(deps, runtime, copy, branch);
  const { doc } = await snapshotAt(deps.sqlite, getDesignRuntime(deps).source, branch.id, branch.headRev);
  const design = JSON.stringify(doc);
  return {
    ...{ gameId: original.id, copyId: copy.id, design },
    ...(from === null ? {} : { from }),
    ...exchanged(deps, copy, original),
  };
}

/** What an offer of this version would hold, for its maker to see first; null when git can't say. */
export async function readOffer(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  input: { gameId: string; branchId: string; actor: Actor },
): Promise<OfferContents | null> {
  const copy = findVisibleGame(deps.db, input.gameId, input.actor);
  if (!mayOfferChange(deps.db, copy, input.actor)) throw new ForkError('not_owner', 403);
  if (copy.forkedFromGameId === null) throw new ForkError('not_a_fork', 409);
  const original = findVisibleGame(deps.db, copy.forkedFromGameId, input.actor);
  const branch = getBranch(deps.sqlite, copy.id, input.branchId);
  if (!offersInGit(copy, original)) return null;
  const offered = await offeredState(deps, runtime, copy, original, branch);
  const result = await runtime.commit.execute({ kind: 'read_offer', ...offered });
  if (result.ok) return result.contents ?? null;
  if (result.unrelated) return null;
  deps.log({ event: 'offer_read_failed', gameId: original.id, copyId: copy.id, reason: reasonOf(result) });
  throw new ForkError('offer_not_committed', 409);
}

export async function dropUnsent(
  deps: AppDeps,
  { commit }: ReleaseRuntime,
  { offerId, copy, original }: Pick<Offered, 'offerId' | 'copy' | 'original'>,
) {
  const dropped = { kind: 'drop_offer' as const, gameId: original.id, copyId: copy.id, offer: offerBranch(offerId) };
  const reason = await commit.execute(dropped).then(reasonOf, (error: unknown) => (error as Error).message);
  if (reason !== undefined) deps.log({ event: 'offer_drop_failed', gameId: original.id, offerId, reason });
}

/** Writes down that an offer was sent. Without that nothing knows of its commit, so no repository keeps it. */
export async function orDropped<T>(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  offer: Pick<Offered, 'offerId' | 'copy' | 'original'>,
  sent: OfferCommit,
  record: () => T,
): Promise<T> {
  try {
    return record();
  } catch (error) {
    if (sent.offeredCommit !== null) await dropUnsent(deps, runtime, offer);
    throw error;
  }
}

type Offered = { offerId: string; copy: GameRow; original: GameRow; branch: Branch; sourceBuildId: string };

export const isEmpty = ({ values, saved, assets, code }: OfferContents) =>
  values === 0 && saved.length === 0 && !assets && code.count === 0;

/** Refuses an offer that its owner couldn't take: its maker hears it before sending, and can put it right. */
async function requireTakeable(deps: AppDeps, runtime: ReleaseRuntime, offer: Offered, sent: OfferCommit) {
  const { offerId: id, copy, original, branch, sourceBuildId } = offer;
  const main = getBranch(deps.sqlite, original.id, 'main');
  const names = { id, targetGameId: original.id, sourceGameId: copy.id, sourceBranchId: branch.id };
  await planCommittedOffer(
    deps,
    runtime,
    { ...names, ...sent, toRev: branch.headRev, sourceBuildId },
    { targetBranchId: main.id, from: await forkGitShaFor(deps, original, main) },
  );
}

/** Makes the offer a commit of the copy and brings it to the original; nothing when git can't hold it. */
export async function commitOffer(deps: AppDeps, runtime: ReleaseRuntime, offer: Offered): Promise<OfferCommit> {
  const { offerId, copy, original, branch } = offer;
  const offered = await offeredState(deps, runtime, copy, original, branch);
  const waiting = deps.db
    .select()
    .from(forkOffers)
    .where(
      and(
        ...[eq(forkOffers.sourceBranchId, branch.id), eq(forkOffers.targetGameId, original.id)],
        ...[eq(forkOffers.fromRev, 1), eq(forkOffers.toRev, branch.headRev)],
        ...[eq(forkOffers.status, 'offered'), isNotNull(forkOffers.offeredCommit)],
      ),
    )
    .orderBy(desc(forkOffers.createdAt), desc(forkOffers.id))
    .get();
  const result = await runtime.commit.execute({
    kind: 'bring_offer',
    ...offered,
    offer: offerBranch(offerId),
    ...(copy.unreleasedInGit ? {} : { unreleased: true as const }),
    ...(waiting ? { waiting: waiting.offeredCommit! } : {}),
  });
  if (result.ok) {
    const sent = {
      offeredCommit: result.sha,
      broughtAt: result.stays ? null : runtime.now().toISOString(),
      contents: result.contents ? JSON.stringify(result.contents) : null,
    };
    try {
      if (result.contents && isEmpty(result.contents)) throw new ForkError('no_change', 422);
      /* One that waits in the copy is compared when it is taken: until then nobody else may read it. */
      if (!result.stays) await requireTakeable(deps, runtime, offer, sent);
    } catch (error) {
      if (result.sha !== waiting?.offeredCommit) await dropUnsent(deps, runtime, offer);
      throw error;
    }
    return sent;
  }
  if (result.unrelated) return notInGit;
  const refusal = mergeRefusal(result);
  if (refusal.code !== 'offer_not_committed') throw refusal;
  deps.log({ event: 'offer_commit_failed', gameId: original.id, copyId: copy.id, reason: reasonOf(result) });
  throw new ForkError('offer_not_committed', 409);
}
