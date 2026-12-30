import { DesignDocSchema, type BoundaryVerdict, type MergePlan } from '@ogm/contracts';
import type { schema } from '@ogm/db';

import type { AppDeps } from '../app/types.js';
import { UnsafeOfferDelta } from '../branches/offer-delta.js';
import { prepareTakenPlan } from '../branches/offer-merge.js';
import { getDesignRuntime } from '../design/routes.js';
import { offerBranch } from '../editor-commits/offers.js';
import { reasonOf } from '../editor-commits/retry.js';
import type { ReleaseRuntime } from '../releases/service.js';
import { ForkError } from './fork-source.js';

type Offer = typeof schema.forkOffers.$inferSelect;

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
  const names = { gameId, copyId: sourceGameId, offer: offerBranch(id) };
  const result = await runtime.commit.execute({ kind: 'compare_offer', ...names, sha: offeredCommit, from });
  if (!result.ok) {
    if (result.clashes)
      throw new ForkError('offer_code_clash', 409, { error: 'offer_code_clash', clashes: result.clashes });
    if (isNamed(result.verdict)) throw new ForkError('offer_refused', 422, { verdict: result.verdict });
    deps.log({ event: 'offer_take_failed', gameId, copyId: sourceGameId, reason: reasonOf(result) });
    throw new ForkError('offer_not_committed', 409);
  }
  const { design, saved } = result.comparison!;
  const base = DesignDocSchema.parse(JSON.parse(design));
  const input = {
    gameId,
    targetBranchId,
    sourceGameId,
    sourceBranchId,
    toRev,
    sourceBuildId,
    offeredCommit,
    base,
    saved,
  };
  try {
    return await prepareTakenPlan(deps.sqlite, getDesignRuntime(deps).source, input, runtime.now());
  } catch (error) {
    if (error instanceof UnsafeOfferDelta) throw new ForkError('offer_merge_unavailable', 409);
    throw error;
  }
}
