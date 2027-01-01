import { OfferContents, type Branch, type MergePlan, type Release } from '@ogm/contracts';
import { schema } from '@ogm/db';
import type { Actor } from '@ogm/policy';
import { and, desc, eq, isNull } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { forkGitShaFor } from '../branches/fork-sha.js';
import { insertPlan } from '../branches/merge.js';
import { NameTaken, createBranch, getBranch } from '../branches/service.js';
import { stableId } from '../design/store.js';
import { findGame, findVisibleGame, gameCreatorNames, type GameRow } from '../games/games.js';
import { sanitizeForRepo } from '../releases/changelog-policy.js';
import type { ReleaseRuntime } from '../releases/service.js';
import { activeForkReleases } from './fork-history.js';
import { canPlayGame, publishedFork } from './fork-tree.js';
import { isHiddenFrom, userHasOwnerRights } from '../games/review-admin.js';
import { canManageForks, mayOfferChange } from './permissions.js';
import { findForksGame } from './forkable.js';
import { changedAssetChoices, leftOutOf, parseLeftOut, type LeftOut } from './left-out.js';
import { commitOffer, notInGit, offersInGit, orDropped } from './offer-commit.js';
import { offerBuilds, planOffer, sourceBuildForOffer } from './offer-range.js';
import { ForkError } from './service.js';
import { planCommittedOffer } from './taken-commit.js';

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
  leftOut: LeftOut;
  /** What is in it; absent for one that is only a range of design changes. */
  contents?: OfferContents;
  /** Set when who sent it lost access to the copy since then: it can be read and declined, and not taken. */
  senderLostAccess?: true;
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
      source.visibility === 'private' &&
      source.delistedAt === null &&
      userHasOwnerRights(deps.db, source, row.offeredBy);
    const shared =
      (publicFork || privateOffer) && !isHiddenFrom(deps.db, source, actor.userId)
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
        transactions.length > 0 &&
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
      leftOut: parseLeftOut(row.leftOut),
      ...(row.contents === null ? {} : { contents: OfferContents.parse(JSON.parse(row.contents)) }),
      ...(userHasOwnerRights(deps.db, source, row.offeredBy) ? {} : { senderLostAccess: true as const }),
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
  const rights = await runtime.checkRights(
    build.artifactPath,
    original.repoVisibility,
    findGame(deps.db, build.gameId).githubPath,
  );
  if (rights.length) throw new ForkError('rights', 422, { rights });
}

type SentOffer = { offerId: string; copy: GameRow; original: GameRow; branch: Branch; asCommit: boolean };
type SentRange = { fromRev: number; toRev: number; sourceBuildId: string; sourceBaseBuildId: string | null };

/** What is sent: a commit when git can hold it, otherwise a range of the design's changes that its owner could take. */
async function offeredAs(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  { asCommit, range, ...offer }: SentOffer & { range: SentRange },
) {
  const { copy, original, branch } = offer;
  const inGit = asCommit
    ? await commitOffer(deps, runtime, { ...offer, sourceBuildId: range.sourceBuildId })
    : notInGit;
  if (inGit.offeredCommit !== null) return { inGit, assetsChanged: undefined };
  if (range.toRev < range.fromRev) throw new ForkError('no_change', 422);
  await planOffer(deps, original, { sourceGameId: copy.id, sourceBranchId: branch.id, ...range });
  return { inGit, assetsChanged: await changedAssetChoices(deps.db, runtime, copy) };
}

/** A fork's owner or an administrator offers a change of one of its versions (revisions fromRev..toRev, by default all of it) back. */
export async function offerChange(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  input: { gameId: string; branchId: string; fromRev?: number; toRev?: number; title?: string; actor: Actor },
): Promise<ForkOffer> {
  const copy = findVisibleGame(deps.db, input.gameId, input.actor);
  if (!mayOfferChange(deps.db, copy, input.actor)) throw new ForkError('not_owner', 403);
  if (copy.forkedFromGameId === null) throw new ForkError('not_a_fork', 409);
  const original = findVisibleGame(deps.db, copy.forkedFromGameId, input.actor);
  const branch = getBranch(deps.sqlite, copy.id, input.branchId);
  const fromRev = input.fromRev ?? 1;
  const toRev = input.toRev ?? branch.headRev;
  /* A commit holds a whole version, also one whose design nobody changed. */
  const whole = fromRev === 1 && toRev === branch.headRev;
  const asCommit = whole && offersInGit(copy, original);
  if (fromRev < 1 || toRev > branch.headRev || (toRev < fromRev && !asCommit)) throw new ForkError('no_change', 422);
  const { sourceBuild, baseBuild } = offerBuilds(deps, copy.id, branch.id, fromRev, toRev);
  await requireOfferRights(deps, runtime, sourceBuild.id, original);
  const offerId = stableId('offer', runtime.now());
  const range = { fromRev, toRev, sourceBuildId: sourceBuild.id, sourceBaseBuildId: baseBuild?.id ?? null };
  const { inGit, assetsChanged } = await offeredAs(deps, runtime, { offerId, copy, original, branch, asCommit, range });
  const row = await orDropped(deps, runtime, { offerId, copy, original }, inGit, () =>
    deps.sqlite
      .transaction(() => {
        const current = getBranch(deps.sqlite, copy.id, branch.id);
        const currentCopy = findVisibleGame(deps.db, copy.id, input.actor);
        const currentOriginal = findVisibleGame(deps.db, original.id, input.actor);
        if (
          current.headRev !== branch.headRev ||
          current.latestBuildId !== branch.latestBuildId ||
          currentCopy.forkedFromGameId !== original.id ||
          !mayOfferChange(deps.db, currentCopy, input.actor) ||
          currentOriginal.repoVisibility !== original.repoVisibility
        )
          throw new ForkError('offer_source_changed', 409);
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
              eq(schema.forkOffers.status, 'offered'),
              inGit.offeredCommit === null
                ? isNull(schema.forkOffers.offeredCommit)
                : eq(schema.forkOffers.offeredCommit, inGit.offeredCommit),
            ),
          )
          .get();
        const leftOut = leftOutOf(deps.db, copy, assetsChanged, { ...inGit, branch, fromRev });
        if (existing) {
          deps.db.update(schema.forkOffers).set({ leftOut }).where(eq(schema.forkOffers.id, existing.id)).run();
          return { ...existing, leftOut };
        }
        const now = runtime.now();
        const row: OfferRow = {
          id: offerId,
          sourceGameId: copy.id,
          sourceBranchId: branch.id,
          fromRev,
          toRev,
          sourceBaseBuildId: baseBuild?.id ?? null,
          sourceBaseGitSha: baseBuild?.gitSha ?? null,
          sourceBuildId: sourceBuild.id,
          sourceGitSha: sourceBuild.gitSha,
          targetGameId: original.id,
          title: input.title ?? (branch.name === 'main' ? copy.title : branch.name),
          offeredBy: input.actor.userId,
          status: 'offered',
          targetBranchId: null,
          mergePlanId: null,
          createdAt: now.toISOString(),
          decidedAt: null,
          leftOut,
          ...inGit,
        };
        deps.db.insert(schema.forkOffers).values(row).run();
        return row;
      })
      .immediate(),
  );
  return offerViews(deps, [row], input.actor)[0]!;
}

/** The changes offered back to this game and not yet decided: its owner's only. */
export function pendingOffers(deps: AppDeps, gameId: string, actor: Actor): ForkOffer[] {
  const game = findForksGame(deps, gameId, actor);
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
    !userHasOwnerRights(deps.db, source, offer.offeredBy) ||
    source.forkedFromGameId !== game.id ||
    source.delistedAt !== null ||
    isHiddenFrom(deps.db, source, actor.userId)
  )
    throw new ForkError('offer_source_changed', 409);
  if (!offer.sourceBuildId) throw new ForkError('offer_build_missing', 409);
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
  const main = getBranch(deps.sqlite, game.id, 'main');
  const forkGitSha = await forkGitShaFor(deps, game, main);
  const prepared = offer.offeredCommit
    ? await planCommittedOffer(deps, runtime, offer, { targetBranchId: main.id, from: forkGitSha })
    : await planOffer(deps, game, {
        sourceGameId: offer.sourceGameId,
        sourceBranchId: offer.sourceBranchId,
        fromRev: offer.fromRev,
        toRev: offer.toRev,
        sourceBuildId: sourceBuild.id,
        sourceBaseBuildId: baseBuild?.id ?? null,
      });
  const { plan, decided } = deps.sqlite
    .transaction(() => {
      recheckOffer(deps, game, offer, input.actor);
      const current = getBranch(deps.sqlite, game.id, main.id);
      if (current.headRev !== main.headRev || current.latestBuildId !== main.latestBuildId)
        throw new ForkError('offer_target_changed', 409);
      const version = createOfferVersion(deps, game.id, offer.title, input.actor.userId, forkGitSha);
      const plan = { ...prepared, targetBranchId: version.id };
      insertPlan(deps.sqlite, plan, version.headRev, runtime.now());
      const decided = { status: 'taken' as const, targetBranchId: version.id, mergePlanId: plan.id };
      const result = deps.db
        .update(schema.forkOffers)
        .set({
          ...decided,
          decidedAt: runtime.now().toISOString(),
          ...(offer.offeredCommit ? { broughtAt: offer.broughtAt ?? runtime.now().toISOString() } : {}),
        })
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
