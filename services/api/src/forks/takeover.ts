/** A copy takes over what its original released since (#4996): the other direction of an offer. */
import type { MergePlan, OfferContents } from '@ogm/contracts';
import { schema } from '@ogm/db';
import type { Actor } from '@ogm/policy';
import { and, desc, eq, isNotNull } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { forkGitShaFor } from '../branches/fork-sha.js';
import { getMergePlan, insertPlan } from '../branches/merge.js';
import { getBranch } from '../branches/service.js';
import { stableId } from '../design/store.js';
import { offerBranch } from '../editor-commits/offers.js';
import { reasonOf } from '../editor-commits/retry.js';
import { findVisibleGame, type GameRow } from '../games/games.js';
import type { ReleaseRuntime } from '../releases/service.js';
import { releasedDesign } from './alias-artifact.js';
import { checkCopyRights, seesFiles } from './copy-check.js';
import { ForkError, requireRelease } from './fork-source.js';
import { requireForkSource } from './forkable.js';
import { requireNoneWaits } from './landed-offer.js';
import { betweenRepositories, dropUnsent, exchanged, isEmpty, orDropped } from './offer-commit.js';
import { createOfferVersion } from './offer-version.js';
import { mayOfferChange } from './permissions.js';
import { mergeRefusal, planCommittedOffer } from './taken-commit.js';

const { branches, forkOffers, overrideSnapshots } = schema;

type Asked = { gameId: string; actor: Actor };
export type Takeover = {
  release: { id: string; version: string };
  /** What would come; null when git can't say, so nothing can be taken over. */
  contents: OfferContents | null;
};

/** The copy, its original and the original's live release, for who may bring the one into the other. */
function sidesOf(deps: AppDeps, { gameId, actor }: Asked) {
  const copy = findVisibleGame(deps.db, gameId, actor);
  if (!mayOfferChange(deps.db, copy, actor)) throw new ForkError('not_owner', 403);
  if (copy.forkedFromGameId === null) throw new ForkError('not_a_fork', 409);
  /* It gets what a new copy would get, so whoever may not copy the original now doesn't get it this way either. */
  const original = requireForkSource(deps, copy.forkedFromGameId, actor);
  if (original.publishedReleaseId === null) throw new ForkError('not_published', 409);
  return { copy, original, source: requireRelease(deps, original.id, original.publishedReleaseId) };
}
type Sides = ReturnType<typeof sidesOf>;

const commitAsked = (deps: AppDeps, { copy, original, source }: Sides) => ({
  ...{ kind: 'take_over' as const, gameId: copy.id, originalId: original.id, sha: source.foldSha },
  ...exchanged(deps, copy, original),
});

function refusalOf(deps: AppDeps, { copy, original }: Sides, result: Parameters<typeof mergeRefusal>[0]): ForkError {
  if (result.unrelated) return new ForkError('takeover_not_in_git', 409);
  const refusal = mergeRefusal(result);
  if (refusal.code !== 'offer_not_committed') return refusal;
  deps.log({ event: 'takeover_failed', gameId: copy.id, originalId: original.id, reason: reasonOf(result) });
  return new ForkError('takeover_not_committed', 409);
}

/** What the original's last release would bring into the copy, for its maker to see first. Nothing changes. */
export async function readTakeover(deps: AppDeps, runtime: ReleaseRuntime, asked: Asked): Promise<Takeover> {
  const sides = sidesOf(deps, asked);
  const { id, version } = sides.source.release;
  const release = { id, version };
  if (!betweenRepositories(sides.copy, sides.original)) return { release, contents: null };
  requireNoneWaits(deps, sides.copy.id);
  const result = await runtime.commit.execute(commitAsked(deps, sides));
  if (result.ok) return { release, contents: result.contents ?? null };
  if (result.unrelated) return { release, contents: null };
  throw refusalOf(deps, sides, result);
}

/** The version that took this release over and that its maker still works on. Pressing twice makes no second one. */
function openTakeover(deps: AppDeps, { copy, original, source }: Sides): MergePlan | undefined {
  const rows = deps.db
    .select({ planId: forkOffers.mergePlanId })
    .from(forkOffers)
    .innerJoin(branches, and(eq(branches.id, forkOffers.targetBranchId), eq(branches.status, 'active')))
    .where(
      and(
        ...[eq(forkOffers.sourceGameId, original.id), eq(forkOffers.targetGameId, copy.id)],
        ...[eq(forkOffers.status, 'taken'), eq(forkOffers.sourceGitSha, source.foldSha)],
        isNotNull(forkOffers.mergePlanId),
      ),
    )
    .orderBy(desc(forkOffers.createdAt), desc(forkOffers.id))
    .all();
  const plans = rows.map(({ planId }) => getMergePlan(deps.sqlite, copy.id, planId!));
  return plans.find(({ status }) => status !== 'abandoned');
}

/** Another press was first: what this one brought goes away again. */
class AlreadyOpen extends Error {
  constructor(readonly plan: MergePlan) {
    super('this release is taken over already');
    this.name = 'AlreadyOpen';
  }
}

/** What may have changed while git was asked. */
function requireSame(deps: AppDeps, asked: Asked, { copy, original, source }: Sides) {
  const now = sidesOf(deps, asked);
  const place = ({ repoVisibility, githubOwner, githubRepo, githubPath }: GameRow) =>
    JSON.stringify([repoVisibility, githubOwner, githubRepo, githubPath]);
  if (now.original.id !== original.id || now.source.release.id !== source.release.id)
    throw new ForkError('takeover_release_changed', 409);
  if (place(now.copy) !== place(copy)) throw new ForkError('offer_target_changed', 409);
}

/** Where the released design stands in the original. */
function releasedFrom(deps: AppDeps, { source: { release, build, foldSha } }: Sides) {
  const snapshot = deps.db.select().from(overrideSnapshots).where(eq(overrideSnapshots.id, release.snapshotId)).get()!;
  return {
    ...{ sourceBranchId: snapshot.branchId, fromRev: 1, toRev: snapshot.headRev },
    ...{ sourceBuildId: build.id, sourceGitSha: foldSha },
  };
}

/** Brings the release into the copy's repository, beside everything there. */
async function bring(deps: AppDeps, runtime: ReleaseRuntime, sides: Sides, offerId: string) {
  const result = await runtime.commit.execute({ ...commitAsked(deps, sides), offer: offerBranch(offerId) });
  if (!result.ok) throw refusalOf(deps, sides, result);
  if (!result.contents || isEmpty(result.contents)) {
    await dropUnsent(deps, runtime, placeOf(sides, offerId));
    throw new ForkError('no_change', 422);
  }
  const broughtAt = runtime.now().toISOString();
  return { offeredCommit: result.sha, broughtAt, contents: JSON.stringify(result.contents) };
}

/** Its commit is in the copy, which takes the place that the original has for an offer. */
const placeOf = ({ copy, original }: Sides, offerId: string) => ({ offerId, copy: original, original: copy });

/**
 * The copy's maker takes over the original's live release, which has to be the one they were shown: a new version of the
 * copy starts from its Main, and the release is planned into it. Main changes only when they merge that version.
 */
export async function takeOver(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  { releaseId, ...asked }: Asked & { releaseId: string },
): Promise<{ plan: MergePlan }> {
  const sides = sidesOf(deps, asked);
  const { copy, original, source } = sides;
  if (source.release.id !== releaseId) throw new ForkError('takeover_release_changed', 409);
  if (!betweenRepositories(copy, original)) throw new ForkError('takeover_not_in_git', 409);
  const open = openTakeover(deps, sides);
  if (open) return { plan: open };
  requireNoneWaits(deps, copy.id);
  const rights = await checkCopyRights(deps, runtime, original, source, copy.repoVisibility);
  if (rights.length)
    throw new ForkError('rights', 422, seesFiles(deps.db, original, asked.actor) ? { rights } : undefined);
  const main = getBranch(deps.sqlite, copy.id, 'main');
  const forkGitSha = await forkGitShaFor(deps, copy, main);
  const offerId = stableId('offer', runtime.now());
  /* Read before anything is brought: what fails here leaves nothing behind. */
  const [from, design] = [releasedFrom(deps, sides), await releasedDesign(deps, source.release)];
  const sent = await bring(deps, runtime, sides, offerId);
  const row = { id: offerId, sourceGameId: original.id, targetGameId: copy.id, ...from, ...sent };
  const prepared = await planCommittedOffer(
    deps,
    runtime,
    { ...row, design },
    { targetBranchId: main.id, from: forkGitSha },
  ).catch(async (error: unknown) => {
    await dropUnsent(deps, runtime, placeOf(sides, offerId));
    throw error;
  });
  const record = () => {
    requireSame(deps, asked, sides);
    const other = openTakeover(deps, sides);
    if (other) throw new AlreadyOpen(other);
    const current = getBranch(deps.sqlite, copy.id, main.id);
    if (current.headRev !== main.headRev || current.latestBuildId !== main.latestBuildId)
      throw new ForkError('offer_target_changed', 409);
    const title = `${original.title} ${source.release.version}`;
    const version = createOfferVersion(deps, copy.id, title, asked.actor.userId, forkGitSha);
    const plan = { ...prepared, targetBranchId: version.id };
    const at = runtime.now();
    insertPlan(deps.sqlite, plan, version.headRev, at);
    const decided = { status: 'taken' as const, targetBranchId: version.id, mergePlanId: plan.id };
    const when = { createdAt: at.toISOString(), decidedAt: at.toISOString() };
    deps.db
      .insert(forkOffers)
      .values({ ...row, ...decided, ...when, title, offeredBy: asked.actor.userId })
      .run();
    return { plan };
  };
  try {
    return await orDropped(deps, runtime, placeOf(sides, offerId), sent, () =>
      deps.sqlite.transaction(record).immediate(),
    );
  } catch (error) {
    if (error instanceof AlreadyOpen) return { plan: error.plan };
    throw error;
  }
}
