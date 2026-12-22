import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { paidApisDuringGameplay } from '../gameplay/policy.js';
import { heldRound, latestPlayCheck, phonePass } from '../review-rounds/play-checks.js';
import { ReleaseError } from './errors.js';
import { requireGameBranch, requireMainBuild } from './preview.js';
import { withPublishLock } from './publish-lock.js';
import {
  canAutomaticallyPublish,
  candidateRevisionFailed,
  failedCandidateRevisionPrefix,
  failedReleasePrefix,
  invalidateReleasePass,
  passedReleaseRevision,
  promotionRefused,
  failedReleaseSnapshotPrefix,
  recordFailedCandidateRevision,
  recordFailedRelease,
  recordReleaseCheck,
  recordReleasePass,
  recordPromotionRefusal,
  releaseCheck,
  releaseCheckActor,
  releaseCheckEnabled,
  releaseCheckPrefix,
  releaseFailed,
  releaseSnapshotFailed,
  skipSupersededCandidates,
} from './release-check-store.js';
import { requireReleaseArtifact } from './artifact.js';
import { checkAfterRefusal } from './refused-release.js';
import { publish, requireReleasePolicy, requireSamePaidReleasePolicy, type ReleaseRuntime } from './service.js';

type BuildRef = { gameId: string; slug: string; buildId: string; gitSha: string };
type ReviewRef = BuildRef & { reviewPending: 0 | 1 };
type LiveRef = ReviewRef & { releaseId: string };
type CandidateRef = BuildRef & { designRev: number };
type Outcome = {
  publishResult: 'pending' | 'published' | 'failed' | 'skipped';
  buildId: string;
  releaseId?: string;
  rolledBack?: boolean;
  skipReason?: 'private';
};

export function releaseCheckInventory(deps: AppDeps, rejectedBuildId: string | null = null) {
  const base = `SELECT g.id AS gameId, COALESCE(g.slug, g.id) AS slug, b.id AS buildId, b.git_sha AS gitSha`;
  const reviewPending = `(b.prototype_review_state = 'pending' AND g.release_state = 'released' AND g.slug IS NOT NULL
                          AND g.slug NOT LIKE 'qa-%') AS reviewPending`;
  const reviewWork = <T extends ReviewRef>({ reviewPending, ...build }: T) => {
    const held = reviewPending === 1 && Boolean(heldRound(deps.db, build.buildId));
    const passed = held && Boolean(phonePass(latestPlayCheck(deps.db, build.buildId)));
    return { ...build, reviewNeedsPlay: held && !passed, reviewNeedsPost: passed };
  };
  const live = deps.sqlite
    .prepare<[string], LiveRef>(
      `${base}, r.id AS releaseId, ${reviewPending} FROM games g
       JOIN releases r ON r.id = g.published_release_id AND r.game_id = g.id
       JOIN builds b ON b.id = r.build_id AND b.game_id = g.id
       JOIN override_snapshots s ON s.id = r.snapshot_id AND s.game_id = g.id AND s.build_id = b.id
       WHERE g.delisted_at IS NULL AND b.status = 'tested' AND b.artifact = 'present'
         AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || b.id AND m.value = 'failed')
       ORDER BY g.id`,
    )
    .all(releaseCheckPrefix)
    .map(reviewWork);
  const candidates = deps.sqlite
    .prepare<[string, string], CandidateRef>(
      `WITH checks AS (
         ${base}, br.head_rev AS designRev, br.latest_build_id AS latestBuildId, b.created_at AS createdAt,
           m.value AS result, EXISTS (
             SELECT 1 FROM publish_checks p WHERE p.game_id = g.id AND p.build_id = b.id AND p.publish_result = 'pending'
           ) AS automatic
         FROM games g JOIN builds b ON b.game_id = g.id
         JOIN branches br ON br.id = b.branch_id AND br.game_id = g.id AND br.name = 'main'
         JOIN app_meta m ON m.key = ? || b.id
         WHERE g.delisted_at IS NULL AND b.status = 'tested' AND b.artifact = 'present'
           AND NOT EXISTS (SELECT 1 FROM app_meta f WHERE f.key = ? || b.id || ':' || br.head_rev)
       ) SELECT gameId, slug, buildId, gitSha, designRev FROM checks
       WHERE (NOT automatic OR buildId = latestBuildId)
         AND (result = 'pending' OR (result = 'passed' AND automatic))
       ORDER BY gameId, createdAt DESC, buildId DESC`,
    )
    .all(releaseCheckPrefix, failedCandidateRevisionPrefix)
    .map((candidate) => ({
      ...candidate,
      playPassed: passedReleaseRevision(deps, candidate.buildId) === candidate.designRev,
    }));
  const rejected = deps.sqlite
    .prepare<[string | null, string | null, string, string, string, string], BuildRef>(
      `WITH failures AS (
         ${base}, ROW_NUMBER() OVER (PARTITION BY g.id ORDER BY b.created_at DESC, b.id DESC) AS rank
         FROM games g JOIN builds b ON b.game_id = g.id
         WHERE g.delisted_at IS NULL AND (? IS NULL OR b.id = ?) AND (
           EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || b.id AND m.value = 'failed')
           OR EXISTS (SELECT 1 FROM publish_checks p JOIN app_meta m ON m.key = ? || b.id
                      WHERE p.game_id = g.id AND p.build_id = b.id AND p.publish_result = 'failed'
                        AND m.value = 'passed')
           OR EXISTS (SELECT 1 FROM publish_checks p JOIN branches br ON br.id = b.branch_id
                      JOIN app_meta m ON m.key = ? || b.id || ':' || br.head_rev
                      WHERE p.game_id = g.id AND p.build_id = b.id AND p.publish_result = 'failed')
           OR EXISTS (SELECT 1 FROM releases r JOIN app_meta m ON m.key = ? || r.id
                      WHERE r.game_id = g.id AND r.build_id = b.id)
         )
       ) SELECT gameId, slug, buildId, gitSha FROM failures WHERE rank = 1 ORDER BY gameId`,
    )
    .all(
      rejectedBuildId,
      rejectedBuildId,
      releaseCheckPrefix,
      releaseCheckPrefix,
      failedCandidateRevisionPrefix,
      failedReleasePrefix,
    );
  const skipped = deps.sqlite
    .prepare<[], ReviewRef>(
      `${base}, ${reviewPending} FROM games g
       JOIN branches br ON br.game_id = g.id AND br.name = 'main'
       JOIN builds b ON b.id = br.latest_build_id AND b.game_id = g.id AND b.branch_id = br.id
       WHERE g.delisted_at IS NULL AND g.visibility = 'private' AND g.published_release_id IS NULL
         AND b.status = 'tested' AND b.artifact = 'present'
         AND EXISTS (
           SELECT 1 FROM publish_checks p WHERE p.game_id = g.id AND p.build_id = b.id AND p.publish_result = 'skipped_private'
         )
       ORDER BY g.id`,
    )
    .all()
    .map(reviewWork);
  return {
    enabled: releaseCheckEnabled(deps),
    artifactReleaseGate: deps.config.artifactReleaseGate === true,
    candidates,
    live,
    rejected,
    skipped,
  };
}

function currentRelease(deps: AppDeps, gameId: string) {
  return deps.sqlite
    .prepare<[string], { id: string; buildId: string; designRev: number; snapshotHash: string }>(
      `SELECT r.id, r.build_id AS buildId, s.head_rev AS designRev, s.sha256 AS snapshotHash FROM games g
       JOIN releases r ON r.id = g.published_release_id AND r.game_id = g.id
       JOIN override_snapshots s ON s.id = r.snapshot_id AND s.game_id = g.id AND s.build_id = r.build_id
       WHERE g.id = ? AND g.delisted_at IS NULL`,
    )
    .get(gameId);
}

function updatePublishResult(
  deps: AppDeps,
  buildId: string,
  result: 'published' | 'skipped' | 'skipped_private' | 'failed',
): boolean {
  const updated = deps.db
    .update(schema.publishChecks)
    .set({ publishResult: result })
    .where(and(eq(schema.publishChecks.buildId, buildId), eq(schema.publishChecks.publishResult, 'pending')))
    .run();
  if (updated.changes > 0 && result === 'failed') checkAfterRefusal(deps, buildId);
  return updated.changes > 0;
}

function candidateCheck(deps: AppDeps, buildId: string) {
  const check = releaseCheck(deps, buildId);
  if (check) return check;
  const skipped = deps.db
    .select({ id: schema.publishChecks.id })
    .from(schema.publishChecks)
    .where(and(eq(schema.publishChecks.buildId, buildId), eq(schema.publishChecks.publishResult, 'skipped')))
    .get();
  if (skipped) return 'skipped';
  throw new ReleaseError('release_check_not_requested', 409);
}

type RollbackTarget = { releaseId: string; gameId: string; id: string; artifactPath: string; snapshotHash: string };

async function previousPlayableRelease(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  game: typeof schema.games.$inferSelect,
  releaseId: string,
  buildId: string,
  snapshotHash: string,
  paidApisAllowed: boolean,
) {
  const predecessors = deps.sqlite
    .prepare<[string, string, string, string, string, string, string, string], RollbackTarget>(
      `WITH RECURSIVE chain(id, prior, seq) AS (
         SELECT id, predecessor_release_id, seq FROM releases WHERE id = ? AND game_id = ?
         UNION ALL
         SELECT r.id, r.predecessor_release_id, r.seq FROM releases r
         JOIN chain c ON r.id = c.prior AND r.seq < c.seq WHERE r.game_id = ?
       )
       SELECT r.id AS releaseId, b.game_id AS gameId, b.id, b.artifact_path AS artifactPath, s.sha256 AS snapshotHash
       FROM chain c JOIN releases r ON r.id = c.id
       JOIN builds b ON b.id = r.build_id AND b.game_id = r.game_id
       JOIN override_snapshots s ON s.id = r.snapshot_id AND s.game_id = r.game_id AND s.build_id = b.id
       WHERE (b.id <> ? OR s.sha256 <> ?) AND b.status = 'tested' AND b.artifact = 'present'
         AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || b.id AND m.value = 'failed')
         AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || r.id)
         AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || b.id || ':' || s.sha256)
       ORDER BY c.seq DESC`,
    )
    .all(
      releaseId,
      game.id,
      game.id,
      buildId,
      snapshotHash,
      releaseCheckPrefix,
      failedReleasePrefix,
      failedReleaseSnapshotPrefix,
    );
  for (const predecessor of predecessors) {
    try {
      await requireReleaseArtifact(deps, predecessor);
      await requireReleasePolicy(deps, runtime, predecessor, game, paidApisAllowed);
      return predecessor;
    } catch (error) {
      if (!(error instanceof ReleaseError) || (error.code !== 'artifact_missing' && error.status !== 422)) throw error;
    }
  }
  return null;
}

async function rejectRelease(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  game: typeof schema.games.$inferSelect,
  build: typeof schema.builds.$inferSelect,
  input: { releaseId?: string; designRev?: number },
): Promise<Outcome> {
  const { releaseId: reportedReleaseId, designRev } = input;
  const { id: gameId } = game;
  const { id: buildId, branchId } = build;
  const skipped = { publishResult: 'skipped', buildId } as const;
  return withPublishLock(deps, gameId, async () => {
    const release = currentRelease(deps, gameId);
    const failure = { publishResult: 'failed', buildId } as const;
    const check = reportedReleaseId ? undefined : candidateCheck(deps, buildId);
    if (check === 'skipped') return skipped;
    // Candidate QA can report a failure after that revision has already been promoted.
    const knownRelease = deps.sqlite
      .prepare<[string, string, string | null, number | null], { id: string; sha256: string }>(
        `SELECT r.id, s.sha256 FROM releases r
         JOIN override_snapshots s ON s.id = r.snapshot_id AND s.game_id = r.game_id AND s.build_id = r.build_id
         WHERE r.game_id = ? AND r.build_id = ? AND (r.id = ? OR s.head_rev = ?) ORDER BY r.seq DESC LIMIT 1`,
      )
      .get(gameId, buildId, reportedReleaseId ?? null, reportedReleaseId ? null : (designRev ?? null));
    const releaseId = knownRelease?.id;
    if (reportedReleaseId && !releaseId) return skipped;
    // A later release tag may still serve the exact build and design that failed.
    const matchesFailure = (pointer: ReturnType<typeof currentRelease>) =>
      !!knownRelease && pointer?.buildId === buildId && pointer.snapshotHash === knownRelease.sha256;
    if (releaseId) {
      if (releaseFailed(deps, releaseId) && !matchesFailure(release)) return failure;
    } else if (check === 'failed' || (designRev !== undefined && candidateRevisionFailed(deps, buildId, designRev)))
      return failure;
    const paidApisAtValidation = paidApisDuringGameplay(deps.db);
    const restore =
      release && matchesFailure(release)
        ? await previousPlayableRelease(
            deps,
            runtime,
            game,
            release.id,
            buildId,
            release.snapshotHash,
            paidApisAtValidation,
          )
        : null;
    return deps.sqlite
      .transaction((): Outcome => {
        const live = currentRelease(deps, gameId);
        if (!releaseId) {
          if (designRev === undefined) return skipped;
          if (live?.buildId === buildId && live.designRev === designRev) throw new ReleaseError('pointer_moved', 409);
          if (skipSupersededCandidates(deps, branchId, buildId)) return skipped;
          if (requireGameBranch(deps, gameId, branchId).headRev !== designRev)
            return { publishResult: 'pending', buildId };
        } else if (live && matchesFailure(live)) {
          requireSamePaidReleasePolicy(deps, paidApisAtValidation);
          // A rebuild or manual rollback may have moved the publication while policy checks were in flight.
          if (
            live.id !== release?.id ||
            (restore &&
              (releaseCheck(deps, restore.id) === 'failed' ||
                releaseFailed(deps, restore.releaseId) ||
                releaseSnapshotFailed(deps, restore.id, restore.snapshotHash)))
          )
            throw new ReleaseError('pointer_moved', 409);
          // Automatic recovery changes the serving pointer only. An explicit rollback can also restore source.
          const moved = deps.sqlite
            .prepare<[string | null, string, string, string, string], { releaseState: string }>(
              `UPDATE games SET published_release_id = ? WHERE id = ? AND published_release_id = ?
               AND delisted_at IS NULL AND visibility = ? AND repo_visibility = ?
               RETURNING release_state AS releaseState`,
            )
            .get(restore?.releaseId ?? null, gameId, live.id, game.visibility, game.repoVisibility);
          if (!moved) throw new ReleaseError('pointer_moved', 409);
          if (live.id !== releaseId) recordFailedRelease(deps, live.id, buildId, live.snapshotHash);
          if (restore && moved.releaseState === 'released')
            deps.db
              .insert(schema.gameHealthReleaseEvents)
              .values({
                gameId,
                gameSlug: game.slug ?? gameId,
                releaseId: restore.releaseId,
                buildId: restore.id,
                createdAt: runtime.now().toISOString(),
              })
              .run();
        }
        if (knownRelease) recordFailedRelease(deps, knownRelease.id, buildId, knownRelease.sha256);
        if (!reportedReleaseId && designRev !== undefined) {
          const hasPriorRelease =
            knownRelease ||
            deps.sqlite
              .prepare('SELECT 1 FROM releases WHERE game_id = ? AND build_id = ? LIMIT 1')
              .get(gameId, buildId);
          if (hasPriorRelease) {
            // A newer design can fail even when an earlier release of the same build is usable.
            recordFailedCandidateRevision(deps, buildId, designRev);
          } else {
            recordReleaseCheck(deps, buildId, 'failed');
          }
          updatePublishResult(deps, buildId, 'failed');
        }
        return matchesFailure(live)
          ? { ...failure, rolledBack: restore !== null, ...(restore ? { releaseId: restore.releaseId } : {}) }
          : failure;
      })
      .immediate();
  });
}

export async function applyReleaseCheck(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  input: { gameId: string; buildId: string; result: 'passed' | 'failed'; releaseId?: string; designRev?: number },
): Promise<Outcome> {
  if (!releaseCheckEnabled(deps)) throw new ReleaseError('release_check_disabled', 409);
  const { gameId, buildId, designRev, result } = input;
  const { build, game } = requireMainBuild(deps, gameId, buildId);
  if (result === 'failed') return rejectRelease(deps, runtime, game, build, input);
  if (designRev !== undefined && promotionRefused(deps, buildId, designRev))
    return { publishResult: 'failed', buildId };
  const check = candidateCheck(deps, buildId);
  if (check === 'failed' || check === 'skipped') return { publishResult: check, buildId };
  const branch = requireGameBranch(deps, gameId, build.branchId);
  const live = currentRelease(deps, gameId);
  const alreadyLive = live?.buildId === buildId && live.designRev === designRev;
  if (!alreadyLive && branch.latestBuildId !== buildId && skipSupersededCandidates(deps, build.branchId, buildId))
    return { publishResult: 'skipped', buildId };
  if (designRev === undefined || branch.headRev !== designRev) return { publishResult: 'pending', buildId };
  if (candidateRevisionFailed(deps, buildId, designRev)) return { publishResult: 'failed', buildId };
  recordReleasePass(deps, buildId, designRev);
  if (alreadyLive) {
    updatePublishResult(deps, buildId, 'published');
    return { publishResult: 'published', buildId, releaseId: live.id };
  }
  const automatic = deps.db
    .select({ id: schema.publishChecks.id })
    .from(schema.publishChecks)
    .where(and(eq(schema.publishChecks.buildId, buildId), eq(schema.publishChecks.publishResult, 'pending')))
    .get();
  const stale = branch.latestBuildId !== buildId;
  if (!automatic || stale || game.delistedAt !== null || !canAutomaticallyPublish(deps, game)) {
    const privateSkip = automatic && !stale && game.delistedAt === null && game.visibility === 'private';
    if (automatic) updatePublishResult(deps, buildId, privateSkip ? 'skipped_private' : 'skipped');
    return { publishResult: 'skipped', buildId, ...(privateSkip ? { skipReason: 'private' } : {}) };
  }
  const paidApisAtPromotion = paidApisDuringGameplay(deps.db);
  try {
    const released = await publish(deps, runtime, {
      gameId,
      buildId,
      actor: releaseCheckActor,
      mode: 'automatic',
      expectedReleaseId: live?.id ?? null,
    });
    updatePublishResult(deps, buildId, 'published');
    return { publishResult: 'published', buildId, releaseId: released.id };
  } catch (error) {
    if (error instanceof ReleaseError && error.code === 'artifact_missing') {
      return deps.sqlite
        .transaction((): Outcome => {
          const nowLive = currentRelease(deps, gameId);
          if (nowLive?.buildId === buildId && nowLive.designRev === designRev) {
            updatePublishResult(deps, buildId, 'published');
            return { publishResult: 'published', buildId, releaseId: nowLive.id };
          }
          const currentBranch = requireGameBranch(deps, gameId, build.branchId);
          if (currentBranch.latestBuildId !== buildId) {
            updatePublishResult(deps, buildId, 'skipped');
            return { publishResult: 'skipped', buildId };
          }
          // Let scoped play verify the missing file before rejecting the candidate.
          if (currentBranch.headRev === designRev) invalidateReleasePass(deps, buildId, designRev);
          return { publishResult: 'pending', buildId };
        })
        .immediate();
    }
    if (error instanceof ReleaseError && error.code === 'pointer_moved') {
      const nowLive = currentRelease(deps, gameId);
      if (nowLive?.buildId === buildId && nowLive.designRev === designRev) {
        updatePublishResult(deps, buildId, 'published');
        return { publishResult: 'published', buildId, releaseId: nowLive.id };
      }
    }
    if (
      error instanceof ReleaseError &&
      ['design_superseded', 'release_check_required', 'release_policy_changed'].includes(error.code)
    )
      return { publishResult: 'pending', buildId };
    if (error instanceof ReleaseError && error.code === 'release_check_failed')
      return rejectRelease(deps, runtime, game, build, { designRev });
    if (
      error instanceof ReleaseError &&
      ['game_unpublished', 'build_superseded', 'job_not_active'].includes(error.code)
    ) {
      updatePublishResult(deps, buildId, 'skipped');
      return { publishResult: 'skipped', buildId };
    }
    if (
      error instanceof ReleaseError &&
      ['gate_refused', 'rights', 'provider_credential', 'paid_integration'].includes(error.code)
    ) {
      const sourceGateUnavailable =
        error.code === 'gate_refused' &&
        error.payload &&
        'verdict' in error.payload &&
        error.payload.verdict.reasons.some(
          ({ code, detail }) =>
            code === 'denylist' &&
            (detail.startsWith('gate error:') ||
              detail === 'blocklist unavailable' ||
              detail === 'github rate limited' ||
              detail === 'main moved during design fold'),
        );
      const publishResult = deps.sqlite
        .transaction(() => {
          const currentBranch = requireGameBranch(deps, gameId, build.branchId);
          const currentGame = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
          if (currentBranch.latestBuildId !== buildId || !currentGame || currentGame.delistedAt !== null) {
            updatePublishResult(deps, buildId, 'skipped');
            return 'skipped';
          }
          // A source outage or a changed revision or policy needs another check.
          if (
            sourceGateUnavailable ||
            currentBranch.headRev !== designRev ||
            currentGame.visibility !== game.visibility ||
            currentGame.repoVisibility !== game.repoVisibility ||
            paidApisDuringGameplay(deps.db) !== paidApisAtPromotion
          )
            return 'pending';
          if (!updatePublishResult(deps, buildId, 'failed') && !promotionRefused(deps, buildId, designRev))
            return 'skipped';
          recordPromotionRefusal(deps, buildId, designRev);
          return 'failed';
        })
        .immediate();
      if (publishResult === 'failed')
        deps.log({ event: 'build_auto_publish_failed', gameId, buildId, code: error.code });
      return { publishResult, buildId };
    }
    throw error;
  }
}
