import type { MergePlan, Release } from '@ogm/contracts';
import { schema } from '@ogm/db';
import type { Actor } from '@ogm/policy';
import { and, desc, eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { forkGitShaFor } from '../branches/fork-sha.js';
import { createOfferMergePlan } from '../branches/merge.js';
import { NameTaken, archiveBranch, createBranch, getBranch } from '../branches/service.js';
import { getDesignRuntime } from '../design/routes.js';
import { stableId } from '../design/store.js';
import { findVisibleGame, gameCreatorNames, getGameAccess, type GameRow } from '../games/games.js';
import { sanitizeForRepo } from '../releases/changelog-policy.js';
import type { ReleaseRuntime } from '../releases/service.js';
import { activeForkReleases } from './fork-history.js';
import { canPlayGame, publishedFork } from './fork-tree.js';
import { canManageForks } from './permissions.js';
import { ForkError } from './service.js';

type OfferRow = typeof schema.forkOffers.$inferSelect;
type Snapshot = { id: string; branchId: string; rev: number };
type OfferFactsCache = { histories: Map<string, Release[]>; snapshots: Map<string, Map<string, Snapshot>> };
type OfferedTransaction = { id: string; rev: number; label: string; kind: string };

export type ForkOffer = {
  id: string;
  title: string;
  from: { id: string; title: string };
  creatorName: string;
  status: OfferRow['status'];
  baseReleaseId: string | null;
  baseVersion: string | null;
  features: Array<{ text: string; version: string }>;
  estimateSummary: string | null;
};

const BRANCH_NAME_MAX = 60;

function isOwner(game: GameRow, actor: Actor): boolean {
  return canManageForks(game, actor);
}

function privateOfferNotes(
  deps: AppDeps,
  source: GameRow,
  branchId: string,
  transactions: OfferedTransaction[],
  releases: Release[],
  cache: OfferFactsCache,
) {
  let snapshots = cache.snapshots.get(source.id);
  if (!snapshots) {
    snapshots = new Map(
      deps.db
        .select({
          id: schema.overrideSnapshots.id,
          branchId: schema.overrideSnapshots.branchId,
          rev: schema.overrideSnapshots.headRev,
        })
        .from(schema.overrideSnapshots)
        .where(eq(schema.overrideSnapshots.gameId, source.id))
        .all()
        .map((snapshot) => [snapshot.id, snapshot]),
    );
    cache.snapshots.set(source.id, snapshots);
  }
  const labels = sanitizeForRepo(source, {
    summary: 'Updates',
    items: transactions.map((transaction) => ({ kind: 'change', txId: transaction.id, text: transaction.label })),
  }).items;
  return transactions.flatMap((transaction, index) => {
    const text = labels[index]?.text;
    const release = releases.find((candidate) => {
      const snapshot = snapshots.get(candidate.snapshotId);
      return snapshot?.branchId === branchId && snapshot.rev >= transaction.rev;
    });
    return transaction.kind === 'manual' && release && text && text !== '(edited)'
      ? [{ txId: transaction.id, text, version: release.version }]
      : [];
  });
}

function offerFacts(deps: AppDeps, row: OfferRow, source: GameRow, actor: Actor, cache: OfferFactsCache) {
  const empty = { baseReleaseId: null, baseVersion: null, features: [], estimateSummary: null };
  try {
    const target = deps.db.select().from(schema.games).where(eq(schema.games.id, row.targetGameId)).get();
    const base =
      target && canPlayGame(deps, target, actor) && source.forkedFromReleaseId
        ? deps.db
            .select()
            .from(schema.releases)
            .where(
              and(eq(schema.releases.id, source.forkedFromReleaseId), eq(schema.releases.gameId, row.targetGameId)),
            )
            .get()
        : undefined;
    const result = { ...empty, baseReleaseId: base?.id ?? null, baseVersion: base?.version ?? null };
    const publicFork =
      source.visibility === 'listed' && source.releaseState === 'released' && source.delistedAt === null;
    const privateOffer =
      source.visibility === 'private' && source.delistedAt === null && source.ownerId === row.offeredBy;
    const shared =
      (publicFork || privateOffer) && getGameAccess(deps.db, source.id, actor.userId) !== 'hide'
        ? publishedFork(deps, source)
        : undefined;
    if (!shared) return result;
    const transactions = deps.sqlite
      .prepare<[string, string, number, number], OfferedTransaction>(
        'SELECT id, rev, label, kind FROM design_transactions WHERE game_id = ? AND branch_id = ? AND rev BETWEEN ? AND ? ORDER BY rev',
      )
      .all(source.id, row.sourceBranchId, row.fromRev, row.toRev);
    const ids = new Set(transactions.map((transaction) => transaction.id));
    let releases = [shared];
    if (privateOffer) {
      const key = `${source.id}:${shared.id}`;
      releases = cache.histories.get(key) ?? activeForkReleases(deps, source.id, shared) ?? [shared];
      cache.histories.set(key, releases);
    }
    const notes = privateOffer
      ? privateOfferNotes(deps, source, row.sourceBranchId, transactions, releases, cache)
      : shared.changelog.items
          .filter((note) => note.txId && ids.has(note.txId))
          .map((note) => ({ ...note, version: shared.version }));
    const covered = new Set(
      notes.filter((note) => note.txId && note.text !== '(edited)' && note.text.trim()).map((note) => note.txId),
    );
    const summary = `Merge changes: ${notes.map((note) => note.text).join('. ')}`;
    return {
      ...result,
      features: notes.map((note) => ({ text: note.text, version: note.version })),
      estimateSummary:
        transactions.length === row.toRev - row.fromRev + 1 &&
        transactions.every((transaction) => covered.has(transaction.id)) &&
        summary.length <= 2000
          ? summary
          : null,
    };
  } catch {
    // A malformed optional changelog must not make an already-decided offer look undecided.
    return empty;
  }
}

function offerViews(deps: AppDeps, rows: OfferRow[], actor: Actor): ForkOffer[] {
  const cache: OfferFactsCache = { histories: new Map(), snapshots: new Map() };
  const sources = rows.map((row) =>
    deps.db.select().from(schema.games).where(eq(schema.games.id, row.sourceGameId)).get()!,
  );
  const names = gameCreatorNames(deps.db, sources);
  return rows.map((row, index) => {
    const source = sources[index]!;
    return {
      id: row.id,
      title: row.title,
      from: { id: source.id, title: source.title },
      creatorName: names.get(row.sourceGameId) ?? 'Player',
      status: row.status,
      ...offerFacts(deps, row, source, actor, cache),
    };
  });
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

/** A fork's owner offers a change of one of its versions (revisions fromRev..toRev, by default all of it) back. */
export async function offerChange(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  input: { gameId: string; branchId: string; fromRev?: number; toRev?: number; title?: string; actor: Actor },
): Promise<ForkOffer> {
  const copy = findVisibleGame(deps.db, input.gameId, input.actor);
  if (copy.ownerId !== input.actor.userId || !canManageForks(copy, input.actor)) throw new ForkError('not_owner', 403);
  if (copy.forkedFromGameId === null) throw new ForkError('not_a_fork', 409);
  const original = findVisibleGame(deps.db, copy.forkedFromGameId, input.actor);
  const branch = getBranch(deps.sqlite, copy.id, input.branchId);
  const fromRev = input.fromRev ?? 1;
  const toRev = input.toRev ?? branch.headRev;
  if (fromRev < 1 || toRev < fromRev || toRev > branch.headRev) throw new ForkError('no_change', 422);
  await requireOfferRights(deps, runtime, branch.latestBuildId, original);

  const existing = deps.db
    .select()
    .from(schema.forkOffers)
    .where(
      and(
        eq(schema.forkOffers.sourceBranchId, branch.id),
        eq(schema.forkOffers.fromRev, fromRev),
        eq(schema.forkOffers.toRev, toRev),
        eq(schema.forkOffers.status, 'offered'),
      ),
    )
    .get();
  if (existing) return offerViews(deps, [existing], input.actor)[0]!;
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
  deps.db.insert(schema.forkOffers).values(row).run();
  return offerViews(deps, [row], input.actor)[0]!;
}

/** The changes offered back to this game and not yet decided: its owner's only. */
export function pendingOffers(deps: AppDeps, gameId: string, actor: Actor): ForkOffer[] {
  const game = findVisibleGame(deps.db, gameId, actor);
  if (!isOwner(game, actor)) return [];
  const rows = deps.db
    .select()
    .from(schema.forkOffers)
    .where(and(eq(schema.forkOffers.targetGameId, game.id), eq(schema.forkOffers.status, 'offered')))
    .orderBy(desc(schema.forkOffers.createdAt))
    .all();
  return offerViews(deps, rows, actor);
}

function pendingOffer(deps: AppDeps, gameId: string, offerId: string, actor: Actor) {
  const game = findVisibleGame(deps.db, gameId, actor);
  if (!isOwner(game, actor)) throw new ForkError('not_owner', 403);
  const offer = deps.db
    .select()
    .from(schema.forkOffers)
    .where(and(eq(schema.forkOffers.id, offerId), eq(schema.forkOffers.targetGameId, game.id)))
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
): Promise<{ offer: ForkOffer; plan: MergePlan }> {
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
    .update(schema.forkOffers)
    .set({ ...decided, decidedAt: runtime.now().toISOString() })
    .where(eq(schema.forkOffers.id, offer.id))
    .run();
  return { offer: offerViews(deps, [{ ...offer, ...decided }], input.actor)[0]!, plan };
}

export function declineOffer(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  input: { gameId: string; offerId: string; actor: Actor },
): ForkOffer {
  const { offer } = pendingOffer(deps, input.gameId, input.offerId, input.actor);
  deps.db
    .update(schema.forkOffers)
    .set({ status: 'declined', decidedAt: runtime.now().toISOString() })
    .where(eq(schema.forkOffers.id, offer.id))
    .run();
  return offerViews(deps, [{ ...offer, status: 'declined' }], input.actor)[0]!;
}
