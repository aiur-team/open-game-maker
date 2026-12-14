import type { MergePlan } from '@ogm/contracts';
import { schema } from '@ogm/db';
import type { Actor } from '@ogm/policy';
import { and, desc, eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { forkGitShaFor } from '../branches/fork-sha.js';
import { createOfferMergePlan } from '../branches/merge.js';
import { NameTaken, archiveBranch, createBranch, getBranch } from '../branches/service.js';
import { getDesignRuntime } from '../design/routes.js';
import { stableId } from '../design/store.js';
import { findVisibleGame, gameCreatorNames, type GameRow } from '../games/games.js';
import type { ReleaseRuntime } from '../releases/service.js';
import { ForkError } from './service.js';

type OfferRow = typeof schema.variantOffers.$inferSelect;

export type VariantOffer = {
  id: string;
  title: string;
  from: { id: string; title: string };
  creatorName: string;
  status: OfferRow['status'];
};

const BRANCH_NAME_MAX = 60;

function isOwner(game: GameRow, actor: Actor): boolean {
  return game.ownerId === actor.userId || actor.platformRole === 'admin';
}

function offerViews(deps: AppDeps, rows: OfferRow[]): VariantOffer[] {
  const sources = rows.map((row) =>
    deps.db.select().from(schema.games).where(eq(schema.games.id, row.sourceGameId)).get()!,
  );
  const names = gameCreatorNames(deps.db, sources);
  return rows.map((row, index) => ({
    id: row.id,
    title: row.title,
    from: { id: sources[index]!.id, title: sources[index]!.title },
    creatorName: names.get(row.sourceGameId) ?? 'Player',
    status: row.status,
  }));
}

/** The build an offer's assets come from must be allowed for the original's audience: the same check as a fork. */
async function requireOfferRights(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  buildId: string | null,
  original: GameRow,
): Promise<void> {
  const build = buildId ? deps.db.select().from(schema.builds).where(eq(schema.builds.id, buildId)).get() : undefined;
  if (!build || build.artifact !== 'present') throw new ForkError('offer_build_missing', 409);
  const rights = await runtime.checkRights(build.artifactPath, original.repoVisibility);
  if (rights.length) throw new ForkError('rights', 422, { rights });
}

/** A variant's owner offers a change of one of its versions (revisions fromRev..toRev, by default all of it) back. */
export async function offerChange(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  input: { gameId: string; branchId: string; fromRev?: number; toRev?: number; title?: string; actor: Actor },
): Promise<VariantOffer> {
  const copy = findVisibleGame(deps.db, input.gameId, input.actor);
  if (copy.ownerId !== input.actor.userId) throw new ForkError('not_owner', 403);
  if (copy.forkedFromGameId === null) throw new ForkError('not_a_variant', 409);
  const original = findVisibleGame(deps.db, copy.forkedFromGameId, input.actor);
  const branch = getBranch(deps.sqlite, copy.id, input.branchId);
  const fromRev = input.fromRev ?? 1;
  const toRev = input.toRev ?? branch.headRev;
  if (fromRev < 1 || toRev < fromRev || toRev > branch.headRev) throw new ForkError('no_change', 422);
  await requireOfferRights(deps, runtime, branch.latestBuildId, original);

  const existing = deps.db
    .select()
    .from(schema.variantOffers)
    .where(
      and(
        eq(schema.variantOffers.sourceBranchId, branch.id),
        eq(schema.variantOffers.fromRev, fromRev),
        eq(schema.variantOffers.toRev, toRev),
        eq(schema.variantOffers.status, 'offered'),
      ),
    )
    .get();
  if (existing) return offerViews(deps, [existing])[0]!;
  const now = runtime.now();
  const row: OfferRow = {
    id: stableId('offer', now),
    sourceGameId: copy.id,
    sourceBranchId: branch.id,
    fromRev,
    toRev,
    targetGameId: original.id,
    title: input.title ?? (branch.name === 'main' ? copy.title : branch.name),
    offeredBy: input.actor.userId,
    status: 'offered',
    targetBranchId: null,
    mergePlanId: null,
    createdAt: now.toISOString(),
    decidedAt: null,
  };
  deps.db.insert(schema.variantOffers).values(row).run();
  return offerViews(deps, [row])[0]!;
}

/** The changes offered back to this game and not yet decided: its owner's only. */
export function pendingOffers(deps: AppDeps, gameId: string, actor: Actor): VariantOffer[] {
  const game = findVisibleGame(deps.db, gameId, actor);
  if (!isOwner(game, actor)) return [];
  const rows = deps.db
    .select()
    .from(schema.variantOffers)
    .where(and(eq(schema.variantOffers.targetGameId, game.id), eq(schema.variantOffers.status, 'offered')))
    .orderBy(desc(schema.variantOffers.createdAt))
    .all();
  return offerViews(deps, rows);
}

function pendingOffer(deps: AppDeps, gameId: string, offerId: string, actor: Actor) {
  const game = findVisibleGame(deps.db, gameId, actor);
  if (!isOwner(game, actor)) throw new ForkError('not_owner', 403);
  const offer = deps.db
    .select()
    .from(schema.variantOffers)
    .where(and(eq(schema.variantOffers.id, offerId), eq(schema.variantOffers.targetGameId, game.id)))
    .get();
  if (!offer) throw new ForkError('offer_not_found', 404);
  if (offer.status !== 'offered') throw new ForkError('offer_decided', 409);
  return { game, offer };
}

function createOfferVersion(deps: AppDeps, gameId: string, title: string, userId: string, forkGitSha?: string) {
  const base = [...title.trim()].slice(0, BRANCH_NAME_MAX).join('') || 'Offered change';
  for (let attempt = 1; ; attempt += 1) {
    const suffix = attempt === 1 ? '' : ` ${attempt}`;
    const name = [...base].slice(0, BRANCH_NAME_MAX - suffix.length).join('') + suffix;
    try {
      return createBranch(deps.sqlite, { gameId, name, userId, ...(forkGitSha ? { forkGitSha } : {}) });
    } catch (error) {
      if (!(error instanceof NameTaken) || attempt >= 20) throw error;
    }
  }
}

/**
 * The owner takes an offer: a new version of the original forks from main and the offered change is planned into it,
 * so it goes through the merge screen's conflict cards and never lands on main directly.
 */
export async function takeOffer(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  input: { gameId: string; offerId: string; actor: Actor },
): Promise<{ offer: VariantOffer; plan: MergePlan }> {
  const { game, offer } = pendingOffer(deps, input.gameId, input.offerId, input.actor);
  const sourceBranch = getBranch(deps.sqlite, offer.sourceGameId, offer.sourceBranchId);
  await requireOfferRights(deps, runtime, sourceBranch.latestBuildId, game);
  const main = getBranch(deps.sqlite, game.id, 'main');
  const forkGitSha = await forkGitShaFor(deps, game, main);
  const version = createOfferVersion(deps, game.id, offer.title, input.actor.userId, forkGitSha);
  let plan: MergePlan;
  try {
    plan = await createOfferMergePlan(deps.sqlite, getDesignRuntime(deps).source, {
      gameId: game.id,
      targetBranchId: version.id,
      sourceGameId: offer.sourceGameId,
      sourceBranchId: offer.sourceBranchId,
      fromRev: offer.fromRev,
      toRev: offer.toRev,
    });
  } catch (error) {
    archiveBranch(deps.sqlite, game.id, version.id);
    throw error;
  }
  const decided = { status: 'taken' as const, targetBranchId: version.id, mergePlanId: plan.id };
  deps.db
    .update(schema.variantOffers)
    .set({ ...decided, decidedAt: runtime.now().toISOString() })
    .where(eq(schema.variantOffers.id, offer.id))
    .run();
  return { offer: offerViews(deps, [{ ...offer, ...decided }])[0]!, plan };
}

export function declineOffer(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  input: { gameId: string; offerId: string; actor: Actor },
): VariantOffer {
  const { offer } = pendingOffer(deps, input.gameId, input.offerId, input.actor);
  deps.db
    .update(schema.variantOffers)
    .set({ status: 'declined', decidedAt: runtime.now().toISOString() })
    .where(eq(schema.variantOffers.id, offer.id))
    .run();
  return offerViews(deps, [{ ...offer, status: 'declined' }])[0]!;
}
