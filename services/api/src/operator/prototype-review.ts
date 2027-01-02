import { and, eq, sql } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { ReviewSubmission } from '@ogm/contracts';

import type { AppDeps } from '../app/types.js';
import { currentPublishedBuild } from '../artifacts/published.js';
import { releaseCheck, releaseCheckEnabled } from '../releases/release-check-store.js';
import type { findGameBySlugOrId } from '../games/slug.js';
import { submitRound } from '../review-rounds/store.js';
import { logReviewPublish } from '../review-rounds/feed-log.js';
import { reviewDaemonForGame } from '../review-rounds/daemon.js';
import { keepRoundQuestions } from '../review-rounds/round-questions.js';
import { isReviewStill } from '../review-rounds/still.js';
import {
  heldRound,
  holdRound,
  latestPlayCheck,
  phonePass,
  type PlayCheckRecord,
  playCheckLine,
  playCheckWait,
  releaseHeldRound,
} from '../review-rounds/play-checks.js';
import { ReviewGitHubError } from '../review-rounds/github.js';
import { checkRepoAccess, repoAnswered } from './repo-access.js';

type Game = NonNullable<ReturnType<typeof findGameBySlugOrId>>;
type Result = { status: 200 | 201 | 202 | 400 | 404 | 409 | 422 | 503; body: unknown };

const error = (status: Result['status'], code: string): Result => ({ status, body: { error: { code } } });

/** The tickets no label holds back. Throws when GitHub cannot say, and tells the operator when it refuses the repository. */
async function unheldTickets(deps: AppDeps, game: Game, tickets: readonly string[]): Promise<string[]> {
  if (!game.githubOwner || !game.githubRepo || !deps.registry.reviewHold) throw new Error('review_hold_unavailable');
  const repo = { owner: game.githubOwner, name: game.githubRepo };
  const hold = deps.registry.reviewHold;
  // All at once: the recorder of a play waits 20 s, and each question may take 15.
  const held = await Promise.all(tickets.map((ticket) => hold(`${repo.owner}/${repo.name}`, ticket))).catch(
    async (failure: unknown) => {
      if (failure instanceof ReviewGitHubError && failure.denied) await checkRepoAccess(deps, repo);
      throw failure;
    },
  );
  repoAnswered(deps, repo);
  return tickets.filter((_ticket, index) => !held[index]);
}

/**
 * Post the round that waited for this recorded play, and say how it stands. One that cannot be posted now keeps
 * waiting for the next passing play: the play itself is recorded (#4549).
 */
export async function postHeldReview(deps: AppDeps, game: Game, play: PlayCheckRecord): Promise<{ review?: unknown }> {
  const held = ReviewSubmission.safeParse(heldRound(deps.db, play.build.buildId));
  if (!held.success || !phonePass(play)) return {};
  const { status, body } = await postPrototypeReview(deps, game, held.data).catch((failure: unknown) => {
    deps.log({
      event: 'held_review_failed',
      gameId: game.id,
      buildId: play.build.buildId,
      error: (failure as Error).name,
    });
    return error(503, 'review_post_failed');
  });
  if (status < 400) return { review: body };
  return { review: { state: 'waiting', reason: (body as { error: { code: string } }).error.code } };
}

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
    if (unheld) unheld = await unheldTickets(deps, game, unheld);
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
  const checkout = reviewDaemonForGame(deps.db, game.id)?.checkoutPath;
  await keepRoundQuestions(deps.db, checkout, game, submission);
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
