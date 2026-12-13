import { and, eq, sql } from 'drizzle-orm';
import { schema } from '@ogm/db';
import type { ReviewSubmission } from '@ogm/contracts';

import type { AppDeps } from '../app/types.js';
import { currentPublishedBuild } from '../artifacts/published.js';
import { releaseCheck, releaseCheckEnabled } from '../releases/release-check-store.js';
import type { findGameBySlugOrId } from '../games/slug.js';
import { submitRound } from '../review-rounds/store.js';
import { logReviewPublish } from '../review-rounds/feed-log.js';
import { isReviewStill } from '../review-rounds/still.js';
import {
  holdRound,
  latestPlayCheck,
  phonePass,
  playCheckLine,
  playCheckWait,
  releaseHeldRound,
} from '../review-rounds/play-checks.js';

type Game = NonNullable<ReturnType<typeof findGameBySlugOrId>>;
type Result = { status: 200 | 201 | 202 | 400 | 404 | 409 | 422 | 503; body: unknown };

const error = (status: Result['status'], code: string): Result => ({ status, body: { error: { code } } });

/**
 * Post a published build's prototype review. A game update reaches the creator only after its build passed a
 * gameplay check on a phone (#2150): without one the round is held, and the next passing play posts it.
 */
export async function postPrototypeReview(deps: AppDeps, game: Game, submission: ReviewSubmission): Promise<Result> {
  if (
    submission.track !== 'prototype-publish' ||
    submission.phase !== 'build' ||
    submission.category !== 'gameplay' ||
    (submission.sourceTickets?.length
      ? submission.ticket !== submission.sourceTickets[0]
      : submission.ticket !== 'publish')
  )
    return error(400, 'invalid_prototype_review');
  const build = deps.db
    .select()
    .from(schema.builds)
    .where(eq(schema.builds.id, String(submission.media.find((item) => item.kind === 'build')?.ref)))
    .get();
  if (!build || build.gameId !== game.id || build.gitSha !== submission.sha || build.status !== 'tested')
    return error(404, 'published_build_not_found');
  for (const media of submission.media) {
    if (media.kind === 'clip') {
      const stored = await deps.blobStore.head(media.ref as never);
      if (!stored || stored.mime !== 'video/mp4') return error(422, 'review_media_invalid');
    } else if (media.kind === 'still') {
      const stored = await deps.blobStore.head(media.ref as never);
      if (!stored || !(await isReviewStill(deps.blobStore, media.ref))) return error(422, 'review_media_invalid');
    }
  }
  const existing = deps.db
    .select()
    .from(schema.reviewRounds)
    .where(
      and(
        eq(schema.reviewRounds.gameId, game.id),
        eq(schema.reviewRounds.track, 'prototype-publish'),
        sql`EXISTS (SELECT 1 FROM json_each(${schema.reviewRounds.media}) WHERE json_extract(value, '$.kind') = 'build' AND json_extract(value, '$.ref') = ${build.id})`,
      ),
    )
    .get();
  if (existing) {
    releaseHeldRound(deps.db, build.id);
    deps.db.update(schema.builds).set({ prototypeReviewState: 'posted' }).where(eq(schema.builds.id, build.id)).run();
    return { status: 200, body: { id: existing.id, round: existing.round, state: 'existing' } };
  }
  const nextRelease = releaseCheckEnabled(deps) ? releaseCheck(deps, build.id) : undefined;
  if (nextRelease === 'failed') return error(404, 'published_build_not_found');
  if (nextRelease && currentPublishedBuild(deps, game.id) !== build.id) {
    const privateSkip =
      nextRelease === 'passed' &&
      game.visibility === 'private' &&
      deps.db
        .select({ id: schema.publishChecks.id })
        .from(schema.publishChecks)
        .where(
          and(
            eq(schema.publishChecks.gameId, game.id),
            eq(schema.publishChecks.buildId, build.id),
            eq(schema.publishChecks.publishResult, 'skipped_private'),
          ),
        )
        .get();
    if (!privateSkip) {
      holdRound(deps.db, build.id, submission);
      return { status: 202, body: { state: 'waiting', reason: 'release check pending' } };
    }
  }
  const record = latestPlayCheck(deps.db, build.id);
  const passed = phonePass(record);
  if (!record || !passed) {
    holdRound(deps.db, build.id, submission);
    return { status: 202, body: { state: 'waiting', reason: playCheckWait(build.id, record) } };
  }
  /* A held source ticket leaves the round; only a round whose every source ticket is held is refused. */
  let unheld = submission.sourceTickets?.length ? submission.sourceTickets : undefined;
  try {
    if (submission.sourceTickets?.length) {
      if (!game.githubOwner || !game.githubRepo || !deps.registry.reviewHold)
        throw new Error('review_hold_unavailable');
      unheld = [];
      for (const ticket of submission.sourceTickets)
        if (!(await deps.registry.reviewHold(`${game.githubOwner}/${game.githubRepo}`, ticket))) unheld.push(ticket);
    }
  } catch {
    return error(503, 'review_hold_unavailable');
  }
  if (unheld && !unheld.length) return error(409, 'review_ticket_held');
  const works = [playCheckLine(record, passed), ...(submission.works ?? [])].slice(0, 32);
  const round = submitRound(
    deps.db,
    game.id,
    unheld ? { ...submission, works, ticket: unheld[0]!, sourceTickets: unheld } : { ...submission, works },
  );
  releaseHeldRound(deps.db, build.id);
  deps.db.update(schema.builds).set({ prototypeReviewState: 'posted' }).where(eq(schema.builds.id, build.id)).run();
  await logReviewPublish(
    game.id,
    { ticket: round.ticket, id: round.id, postedAt: round.postedAt },
    deps.log,
    deps.reviewLogPath,
  );
  return { status: 201, body: { id: round.id, round: round.round, state: 'posted' } };
}
