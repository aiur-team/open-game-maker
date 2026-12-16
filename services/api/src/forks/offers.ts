import type { MergePlan, Release } from '@ogm/contracts';
import { schema } from '@ogm/db';
import type { Actor } from '@ogm/policy';
import { and, desc, eq, isNull } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { forkGitShaFor } from '../branches/fork-sha.js';
import { insertPlan } from '../branches/merge.js';
import { prepareOfferMergePlan } from '../branches/offer-merge.js';
import { assertOfferBuildHistory, UnsafeOfferDelta } from '../branches/offer-delta.js';
import { NameTaken, createBranch, getBranch } from '../branches/service.js';
import { getDesignRuntime } from '../design/routes.js';
import { buildAtRevision } from '../design/snapshot.js';
import { readChain, stableId } from '../design/store.js';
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

function checkOfferBuildHistory(deps: AppDeps, branchId: string, baseRevision: number): void {
  try {
    assertOfferBuildHistory(deps.sqlite, branchId, baseRevision);
  } catch (error) {
    if (error instanceof UnsafeOfferDelta) throw new ForkError('offer_build_untrusted', 409);
    throw error;
  }
}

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
  if (!build || build.artifact !== 'present' || build.status !== 'tested')
    throw new ForkError('offer_build_missing', 409);
  const rights = await runtime.checkRights(build.artifactPath, original.repoVisibility);
  if (rights.length) throw new ForkError('rights', 422, { rights });
}

function sourceBuildForOffer(deps: AppDeps, gameId: string, buildId: string) {
  const build = deps.db
    .select()
    .from(schema.builds)
    .where(and(eq(schema.builds.id, buildId), eq(schema.builds.gameId, gameId)))
    .get();
  if (!build || build.artifact !== 'present' || build.status !== 'tested' || !/^[0-9a-f]{40}$/u.test(build.gitSha))
    throw new ForkError('offer_build_missing', 409);
  return build;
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
  checkOfferBuildHistory(deps, branch.id, fromRev - 1);
  const chain = readChain(deps.sqlite, branch.id);
  const sourceId = buildAtRevision(chain, toRev);
  const baseId = buildAtRevision(chain, fromRev - 1);
  if (!sourceId) throw new ForkError('offer_build_missing', 409);
  const sourceBuild = sourceBuildForOffer(deps, copy.id, sourceId);
  const baseBuild = baseId ? sourceBuildForOffer(deps, copy.id, baseId) : null;
  await requireOfferRights(deps, runtime, sourceBuild.id, original);

  const row = deps.sqlite
    .transaction(() => {
      const current = getBranch(deps.sqlite, copy.id, branch.id);
      const currentCopy = findVisibleGame(deps.db, copy.id, input.actor);
      const currentOriginal = findVisibleGame(deps.db, original.id, input.actor);
      if (
        current.headRev !== branch.headRev ||
        current.latestBuildId !== branch.latestBuildId ||
        currentCopy.ownerId !== input.actor.userId ||
        currentCopy.githubOwner !== copy.githubOwner ||
        currentCopy.githubRepo !== copy.githubRepo ||
        currentCopy.githubPath !== copy.githubPath ||
        currentCopy.forkedFromGameId !== original.id ||
        !canManageForks(currentCopy, input.actor) ||
        currentOriginal.repoVisibility !== original.repoVisibility
      )
        throw new ForkError('offer_source_changed', 409);
      checkOfferBuildHistory(deps, branch.id, fromRev - 1);
      const end = sourceBuildForOffer(deps, copy.id, sourceBuild.id);
      const base = baseBuild ? sourceBuildForOffer(deps, copy.id, baseBuild.id) : null;
      if (end.gitSha !== sourceBuild.gitSha || base?.gitSha !== baseBuild?.gitSha)
        throw new ForkError('offer_source_changed', 409);

      const existing = deps.db
        .select()
        .from(schema.forkOffers)
        .where(
          and(
            eq(schema.forkOffers.sourceBranchId, branch.id),
            eq(schema.forkOffers.fromRev, fromRev),
            eq(schema.forkOffers.toRev, toRev),
            baseBuild
              ? eq(schema.forkOffers.sourceBaseBuildId, baseBuild.id)
              : isNull(schema.forkOffers.sourceBaseBuildId),
            baseBuild
              ? eq(schema.forkOffers.sourceBaseGitSha, baseBuild.gitSha)
              : isNull(schema.forkOffers.sourceBaseGitSha),
            eq(schema.forkOffers.sourceBuildId, sourceBuild.id),
            eq(schema.forkOffers.sourceGitSha, sourceBuild.gitSha),
            copy.githubOwner
              ? eq(schema.forkOffers.sourceOwner, copy.githubOwner)
              : isNull(schema.forkOffers.sourceOwner),
            copy.githubRepo ? eq(schema.forkOffers.sourceRepo, copy.githubRepo) : isNull(schema.forkOffers.sourceRepo),
            copy.githubPath === null
              ? isNull(schema.forkOffers.sourcePath)
              : eq(schema.forkOffers.sourcePath, copy.githubPath),
            eq(schema.forkOffers.status, 'offered'),
          ),
        )
        .get();
      if (existing) return existing;
      const now = runtime.now();
      const row: OfferRow = {
        id: stableId('offer', now),
        sourceGameId: copy.id,
        sourceBranchId: branch.id,
        fromRev,
        toRev,
        sourceBaseBuildId: baseBuild?.id ?? null,
        sourceBaseGitSha: baseBuild?.gitSha ?? null,
        sourceBuildId: sourceBuild.id,
        sourceGitSha: sourceBuild.gitSha,
        sourceOwner: copy.githubOwner,
        sourceRepo: copy.githubRepo,
        sourcePath: copy.githubPath,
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
      return row;
    })
    .immediate();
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

function recheckOffer(deps: AppDeps, game: GameRow, offer: OfferRow, actor: Actor) {
  const current = pendingOffer(deps, game.id, offer.id, actor);
  const source = deps.db.select().from(schema.games).where(eq(schema.games.id, offer.sourceGameId)).get();
  if (
    current.game.repoVisibility !== game.repoVisibility ||
    current.game.githubOwner !== game.githubOwner ||
    current.game.githubRepo !== game.githubRepo ||
    current.game.githubPath !== game.githubPath ||
    !source ||
    source.ownerId !== offer.offeredBy ||
    source.githubOwner !== offer.sourceOwner ||
    source.githubRepo !== offer.sourceRepo ||
    source.githubPath !== offer.sourcePath ||
    source.forkedFromGameId !== game.id ||
    source.delistedAt !== null ||
    getGameAccess(deps.db, source.id, actor.userId) === 'hide' ||
    getGameAccess(deps.db, source.id, current.game.ownerId) === 'hide'
  )
    throw new ForkError('offer_source_changed', 409);
  if (!offer.sourceBuildId) throw new ForkError('offer_build_missing', 409);
  checkOfferBuildHistory(deps, offer.sourceBranchId, offer.fromRev - 1);
  const chain = readChain(deps.sqlite, offer.sourceBranchId);
  if (
    buildAtRevision(chain, offer.fromRev - 1) !== offer.sourceBaseBuildId ||
    buildAtRevision(chain, offer.toRev) !== offer.sourceBuildId
  )
    throw new ForkError('offer_source_changed', 409);
  const end = sourceBuildForOffer(deps, offer.sourceGameId, offer.sourceBuildId);
  const base = offer.sourceBaseBuildId ? sourceBuildForOffer(deps, offer.sourceGameId, offer.sourceBaseBuildId) : null;
  if (end.gitSha !== offer.sourceGitSha || (base?.gitSha ?? null) !== offer.sourceBaseGitSha)
    throw new ForkError('offer_build_missing', 409);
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
  if (!offer.sourceBuildId) throw new ForkError('offer_build_missing', 409);
  const sourceBuild = sourceBuildForOffer(deps, offer.sourceGameId, offer.sourceBuildId);
  const baseBuild = offer.sourceBaseBuildId
    ? sourceBuildForOffer(deps, offer.sourceGameId, offer.sourceBaseBuildId)
    : null;
  if (sourceBuild.gitSha !== offer.sourceGitSha || (baseBuild?.gitSha ?? null) !== offer.sourceBaseGitSha)
    throw new ForkError('offer_build_missing', 409);
  await requireOfferRights(deps, runtime, sourceBuild.id, game);
  recheckOffer(deps, game, offer, input.actor);
  const sourceGame = deps.db.select().from(schema.games).where(eq(schema.games.id, offer.sourceGameId)).get()!;
  const main = getBranch(deps.sqlite, game.id, 'main');
  const forkGitSha = await forkGitShaFor(deps, game, main);
  let prepared: MergePlan;
  try {
    prepared = await prepareOfferMergePlan(deps.sqlite, getDesignRuntime(deps).source, {
      gameId: game.id,
      targetBranchId: main.id,
      sourceGameId: offer.sourceGameId,
      sourceBranchId: offer.sourceBranchId,
      fromRev: offer.fromRev,
      toRev: offer.toRev,
      sourceBuildId: sourceBuild.id,
      sourceBaseBuildId: baseBuild?.id ?? null,
    });
  } catch (error) {
    if (error instanceof UnsafeOfferDelta) throw new ForkError('offer_merge_unavailable', 409);
    throw error;
  }
  const { plan, decided } = deps.sqlite
    .transaction(() => {
      recheckOffer(deps, game, offer, input.actor);
      const currentSource = deps.db.select().from(schema.games).where(eq(schema.games.id, offer.sourceGameId)).get();
      if (
        !currentSource ||
        currentSource.githubOwner !== sourceGame.githubOwner ||
        currentSource.githubRepo !== sourceGame.githubRepo ||
        currentSource.githubPath !== sourceGame.githubPath
      )
        throw new ForkError('offer_source_changed', 409);
      const current = getBranch(deps.sqlite, game.id, main.id);
      if (current.headRev !== main.headRev || current.latestBuildId !== main.latestBuildId)
        throw new ForkError('offer_target_changed', 409);
      const version = createOfferVersion(deps, game.id, offer.title, input.actor.userId, forkGitSha);
      const plan = { ...prepared, targetBranchId: version.id };
      insertPlan(deps.sqlite, plan, version.headRev, runtime.now());
      const at = runtime.now().toISOString();
      deps.db
        .insert(schema.forkMergeGates)
        .values({
          offerId: offer.id,
          gameId: game.id,
          stagingBranchId: version.id,
          mainBranchId: main.id,
          sourceFromRevision: offer.fromRev,
          sourceRevision: offer.toRev,
          sourceBaseBuildId: offer.sourceBaseBuildId,
          sourceBaseGitSha: offer.sourceBaseGitSha,
          sourceBuildId: sourceBuild.id,
          sourceGitSha: sourceBuild.gitSha,
          sourceOwner: sourceGame.githubOwner,
          sourceRepo: sourceGame.githubRepo,
          sourcePath: sourceGame.githubPath,
          targetRevision: main.headRev,
          targetBuildId: main.latestBuildId,
          targetGitSha: forkGitSha ?? null,
          targetOwner: game.githubOwner,
          targetRepo: game.githubRepo,
          targetPath: game.githubPath,
          targetOwnerId: game.ownerId,
          targetRepoVisibility: game.repoVisibility,
          createdAt: at,
          updatedAt: at,
        })
        .run();
      const decided = { status: 'taken' as const, targetBranchId: version.id, mergePlanId: plan.id };
      const result = deps.db
        .update(schema.forkOffers)
        .set({ ...decided, decidedAt: runtime.now().toISOString() })
        .where(and(eq(schema.forkOffers.id, offer.id), eq(schema.forkOffers.status, 'offered')))
        .run();
      if (result.changes !== 1) throw new ForkError('offer_decided', 409);
      return { plan, decided };
    })
    .immediate();
  return { offer: offerViews(deps, [{ ...offer, ...decided }], input.actor)[0]!, plan };
}

export function declineOffer(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  input: { gameId: string; offerId: string; actor: Actor },
): ForkOffer {
  const offer = deps.sqlite
    .transaction(() => {
      const { offer } = pendingOffer(deps, input.gameId, input.offerId, input.actor);
      const result = deps.db
        .update(schema.forkOffers)
        .set({ status: 'declined', decidedAt: runtime.now().toISOString() })
        .where(and(eq(schema.forkOffers.id, offer.id), eq(schema.forkOffers.status, 'offered')))
        .run();
      if (result.changes !== 1) throw new ForkError('offer_decided', 409);
      return offer;
    })
    .immediate();
  return offerViews(deps, [{ ...offer, status: 'declined' }], input.actor)[0]!;
}
