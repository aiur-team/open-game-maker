import { and, eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import type { ReviewSubmission } from '@ogm/contracts';
import type { AppDeps } from '../app/types.js';
import { isReviewStill } from './still.js';
import { getRound, submitRound } from './store.js';
import { logReviewPublish } from './feed-log.js';

// A scoped worker may only post a tested build of its game at its own ticket and SHA.
export async function submitPublishedRelay(
  deps: AppDeps,
  gameId: string,
  repo: string,
  submission: ReviewSubmission,
  preflight = false,
): Promise<{ id: string; round: number }> {
  if (
    submission.phase !== 'build' ||
    submission.category !== 'gameplay' ||
    submission.sourceTickets?.some((ticket) => ticket !== submission.ticket)
  )
    throw new Error('invalid_prototype_review');
  const builds = submission.media.filter((item) => item.kind === 'build');
  if (!builds.length) throw new Error('published_build_not_found');
  for (const item of builds) {
    const build = deps.db
      .select()
      .from(schema.builds)
      .where(and(eq(schema.builds.id, item.ref), eq(schema.builds.gameId, gameId)))
      .get();
    if (!build || build.gitSha !== submission.sha || build.status !== 'tested')
      throw new Error('published_build_not_found');
  }
  for (const item of submission.media) {
    if (item.kind === 'still' && !(await isReviewStill(deps.blobStore, item.ref)))
      throw new Error('review_media_invalid');
    if (item.kind === 'clip') {
      const ref = await deps.blobStore.head(item.ref as `sha256:${string}`);
      if (!ref || ref.mime !== 'video/mp4') throw new Error('review_media_invalid');
    }
    if (item.kind === 'audio') throw new Error('review_media_invalid');
  }
  const existing = getRound(deps.db, gameId, submission.id);
  if (existing && preflight) return submitRound(deps.db, gameId, submission);
  if (!existing) {
    if (!deps.registry.reviewHold) throw new Error('review_hold_unavailable');
    let held: boolean;
    try {
      held = await deps.registry.reviewHold(repo, submission.ticket);
    } catch {
      throw new Error('review_hold_unavailable');
    }
    if (held) throw new Error('review_ticket_held');
  }
  class Rollback extends Error {
    constructor(readonly round: { id: string; round: number }) {
      super('rollback');
    }
  }
  if (preflight) {
    try {
      deps.db.transaction((tx) => {
        throw new Rollback(submitRound(tx, gameId, submission));
      });
    } catch (error) {
      if (error instanceof Rollback) return error.round;
      throw error;
    }
    throw new Error('review_preflight_failed');
  }
  const round = deps.db.transaction((tx) => {
    const saved = submitRound(tx, gameId, submission);
    for (const item of builds)
      tx.update(schema.builds).set({ prototypeReviewState: 'posted' }).where(eq(schema.builds.id, item.ref)).run();
    return saved;
  });
  if (!existing)
    await logReviewPublish(
      gameId,
      { ticket: submission.ticket, id: round.id, postedAt: round.postedAt },
      deps.log,
      deps.reviewLogPath,
    );
  return round;
}
