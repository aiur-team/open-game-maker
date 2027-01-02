import {
  DesignDocSchema,
  OfferContents,
  type BoundaryVerdict,
  type CommitResult,
  type DesignDoc,
  type MergePlan,
} from '@ogm/contracts';
import type { schema } from '@ogm/db';

import type { AppDeps } from '../app/types.js';
import { UnsafeOfferDelta } from '../branches/offer-delta.js';
import { prepareTakenPlan } from '../branches/offer-merge.js';
import { getDesignRuntime } from '../design/routes.js';
import { offerBranch } from '../editor-commits/offers.js';
import { reasonOf } from '../editor-commits/retry.js';
import type { ReleaseRuntime } from '../releases/service.js';
import { ForkError } from './fork-source.js';
import { sceneryKnown } from './scenery-known.js';

type Offer = Pick<
  typeof schema.forkOffers.$inferSelect,
  'id' | 'targetGameId' | 'sourceGameId' | 'sourceBranchId' | 'toRev' | 'offeredCommit' | 'sourceBuildId' | 'contents'
> & {
  /** Only for a takeover: the design that was released, which its version may have gone on from since. */
  design?: DesignDoc;
};

/** Why a commit can't be merged into the original, for the one who asked: whose code clashes, or what it may not hold. */
export function mergeRefusal(result: Extract<CommitResult, { ok: false }>): ForkError {
  if (result.clashes)
    return new ForkError('offer_code_clash', 409, { error: 'offer_code_clash', clashes: result.clashes });
  if (isNamed(result.verdict)) return new ForkError('offer_refused', 422, { verdict: result.verdict });
  return new ForkError('offer_not_committed', 409);
}

/** What the original may not hold, as against a check that could not be made now. */
const isNamed = ({ reasons }: BoundaryVerdict) => reasons.some(({ code }) => code !== 'denylist');

/** Merges an offer that is a commit into the commit `from` of the original, as far as its owner need not choose. */
export async function planCommittedOffer(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  offer: Offer,
  { targetBranchId, from }: { targetBranchId: string; from: string | undefined },
): Promise<MergePlan> {
  const { id, targetGameId: gameId, sourceGameId, sourceBranchId, toRev } = offer;
  const [offeredCommit, sourceBuildId] = [offer.offeredCommit!, offer.sourceBuildId!];
  if (!from) throw new ForkError('offer_not_committed', 409);
  const digest = offer.contents && OfferContents.parse(JSON.parse(offer.contents)).digest;
  if (!digest) throw new ForkError('offer_not_committed', 409);
  const names = { gameId, copyId: sourceGameId, offer: offerBranch(id), digest };
  const result = await runtime.commit.execute({ kind: 'compare_offer', ...names, sha: offeredCommit, from });
  if (!result.ok) {
    const refusal = mergeRefusal(result);
    if (refusal.code === 'offer_not_committed')
      deps.log({ event: 'offer_take_failed', gameId, copyId: sourceGameId, reason: reasonOf(result) });
    throw refusal;
  }
  const { design, others = [], own = [], saved } = result.comparison!;
  const parsed = (docs: string[]) => docs.map((doc) => DesignDocSchema.parse(JSON.parse(doc)));
  const known = { last: parsed([design, ...others]), own: parsed(own) };
  const { source } = getDesignRuntime(deps);
  const sides = offer.design
    ? { copyId: gameId, originalId: sourceGameId, release: { branchId: sourceBranchId, rev: toRev } }
    : { copyId: sourceGameId, originalId: gameId };
  const input = {
    gameId,
    targetBranchId,
    sourceGameId,
    sourceBranchId,
    toRev,
    sourceBuildId,
    offeredCommit,
    known,
    scenery: await sceneryKnown(deps.sqlite, source, sides),
    saved,
    ...(offer.design ? { end: offer.design } : {}),
  };
  try {
    return await prepareTakenPlan(deps.sqlite, source, input, runtime.now());
  } catch (error) {
    if (error instanceof UnsafeOfferDelta) throw new ForkError('offer_merge_unavailable', 409);
    throw error;
  }
}
