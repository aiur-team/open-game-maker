import type { MergePlan } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { buildSwitchFrom } from '@ogm/design-log';
import type { Actor } from '@ogm/policy';
import { and, asc, eq, gt } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { UnsafeOfferDelta } from '../branches/offer-delta.js';
import { prepareOfferMergePlan } from '../branches/offer-merge.js';
import { getBranch } from '../branches/service.js';
import { getDesignRuntime } from '../design/routes.js';
import { buildAtRevision } from '../design/snapshot.js';
import { readChain } from '../design/store.js';
import { findVisibleGame, type GameRow } from '../games/games.js';
import { becomesPublic, offersInGit } from './offer-commit.js';
import { mayOfferChange } from './permissions.js';
import { ForkError } from './service.js';

export function sourceBuildForOffer(deps: AppDeps, gameId: string, buildId: string) {
  const build = deps.db
    .select()
    .from(schema.builds)
    .where(and(eq(schema.builds.id, buildId), eq(schema.builds.gameId, gameId)))
    .get();
  if (!build || build.artifact !== 'present' || build.status !== 'tested' || !/^[0-9a-f]{40}$/u.test(build.gitSha))
    throw new ForkError('offer_build_missing', 409);
  return build;
}

/** The builds an offer's range starts from and ends on. */
export function offerBuilds(deps: AppDeps, copyId: string, branchId: string, fromRev: number, toRev: number) {
  const chain = readChain(deps.sqlite, branchId);
  const sourceId = buildAtRevision(chain, toRev);
  const baseId = buildAtRevision(chain, fromRev - 1);
  if (!sourceId) throw new ForkError('offer_build_missing', 409);
  return {
    sourceBuild: sourceBuildForOffer(deps, copyId, sourceId),
    baseBuild: baseId ? sourceBuildForOffer(deps, copyId, baseId) : null,
  };
}

type OfferedRange = Pick<
  Parameters<typeof prepareOfferMergePlan>[2],
  'sourceGameId' | 'sourceBranchId' | 'fromRev' | 'toRev' | 'sourceBuildId' | 'sourceBaseBuildId'
>;

/** What taking the offer would do to the original's main version, or the refusal its owner would get. */
export async function planOffer(deps: AppDeps, original: GameRow, range: OfferedRange): Promise<MergePlan> {
  const targetBranchId = getBranch(deps.sqlite, original.id, 'main').id;
  try {
    return await prepareOfferMergePlan(deps.sqlite, getDesignRuntime(deps).source, {
      ...range,
      gameId: original.id,
      targetBranchId,
    });
  } catch (error) {
    if (error instanceof UnsafeOfferDelta) throw new ForkError('offer_merge_unavailable', 409);
    throw error;
  }
}

/** What a maker is told before sending: the versions with changes, whether taking one lets everyone read it, and whether git can list what is in one. */
export type Offerable = { versions: OfferableVersion[]; becomesPublic: boolean; listed: boolean };
export type OfferableVersion = {
  id: string;
  name: string;
  /** Where its offer starts: after the last new build, because an offer can't cross one until source changes can (#4912). */
  fromRev: number;
  /** Why its owner couldn't take it: so it can't be sent. */
  blocked: 'new_build' | 'no_build' | 'unsupported' | 'changed_outside' | null;
};

/** The versions of a copy with changes, and whether the original could take them, for the maker to know before sending. */
export async function offerableVersions(deps: AppDeps, gameId: string, actor: Actor): Promise<Offerable> {
  const copy = findVisibleGame(deps.db, gameId, actor);
  if (!mayOfferChange(deps.db, copy, actor)) throw new ForkError('not_owner', 403);
  if (copy.forkedFromGameId === null) throw new ForkError('not_a_fork', 409);
  const original = findVisibleGame(deps.db, copy.forkedFromGameId, actor);
  const { branches } = schema;
  const versions = deps.db
    .select({
      ...{ id: branches.id, name: branches.name, headRev: branches.headRev },
      changedOutsideAt: branches.changedOutsideAt,
    })
    .from(branches)
    .where(and(eq(branches.gameId, copy.id), eq(branches.status, 'active'), gt(branches.headRev, 0)))
    .orderBy(asc(branches.createdAt))
    .all();
  const inGit = offersInGit(copy, original);
  const offered = versions.map(async ({ id, name, headRev, changedOutsideAt }) => {
    const changes = readChain(deps.sqlite, id).at(-1)!.txs;
    const fromRev = Math.max(0, ...changes.filter(buildSwitchFrom).map(({ rev }) => rev)) + 1;
    const version = { id, name, fromRev };
    /* Its branch no longer holds what its maker saves here. */
    if (inGit && changedOutsideAt !== null) return { ...version, blocked: 'changed_outside' as const };
    if (fromRev > headRev) return { ...version, blocked: 'new_build' as const };
    try {
      const { sourceBuild, baseBuild } = offerBuilds(deps, copy.id, id, fromRev, headRev);
      await planOffer(deps, original, {
        sourceGameId: copy.id,
        sourceBranchId: id,
        fromRev,
        toRev: headRev,
        sourceBuildId: sourceBuild.id,
        sourceBaseBuildId: baseBuild?.id ?? null,
      });
      return { ...version, blocked: null };
    } catch (error) {
      if (!(error instanceof ForkError)) throw error;
      return { ...version, blocked: error.code === 'offer_build_missing' ? 'no_build' : 'unsupported' } as const;
    }
  });
  return { versions: await Promise.all(offered), becomesPublic: becomesPublic(copy, original), listed: inGit };
}
