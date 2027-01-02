import { ReviewTrack, gameSourcePrefix } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq, gte, isNull, ne, notInArray, sql } from 'drizzle-orm';

import { reviewRepoPath } from './github.js';
import { ticketRepo } from './landing.js';
import { isSettled, type PromotionContext } from './promotion-github.js';
import { addPromotion, dropPromotion, readPromotion } from './promotion-store.js';
import { latestRoundForTicket, type ReviewRound } from './store.js';

// One pass can hold a publish for three hours, and no approval is looked at meanwhile.
const APPROVAL_WINDOW_MS = 24 * 60 * 60_000;

// A change asked for in the editor's chat takes the path of every approved edit (#4981). Its worker climbs the steps of
// the ticket's review track, so only a thumbs up on the track's last step sends it to players: the ones before approve
// a picture or a trial. Only the game's owner and administrators can start such work and answer its card.

/** Tickets of the chat's jobs whose newest round was approved a short while ago, and that nothing has sent on yet. */
function approvedRounds({ deps, now }: PromotionContext) {
  const { jobs, jobTickets, reviewRounds, games } = schema;
  return deps.db
    .select({ round: reviewRounds, game: games, jobId: jobs.id, home: jobTickets.repo })
    .from(reviewRounds)
    .innerJoin(jobTickets, sql`CAST(${jobTickets.issueNumber} AS TEXT) = ${reviewRounds.ticket}`)
    .innerJoin(jobs, and(eq(jobs.id, jobTickets.jobId), eq(jobs.gameId, reviewRounds.gameId)))
    .innerJoin(games, eq(games.id, reviewRounds.gameId))
    .where(
      and(
        eq(reviewRounds.verdict, 'approved'),
        gte(reviewRounds.verdictAt, new Date(now() - APPROVAL_WINDOW_MS).toISOString()),
        sql`substr(${jobs.idempotencyKey}, 1, 5) = 'chat:'`,
        eq(jobs.branchId, 'main'),
        notInArray(jobs.state, ['failed', 'cancelled']),
        isNull(jobTickets.cancelRequestedAt),
      ),
    )
    .all()
    .flatMap((row) => {
      const { gameId, ticket, id } = row.round;
      if (latestRoundForTicket(deps.db, gameId, ticket)?.id !== id) return [];
      const before = readPromotion(deps.db, gameId, ticket);
      // A newer approval starts over after the one before ended. One asked for before the merge went out with it.
      const wentOut = before && ['live', 'drafted'].includes(before.step);
      const later = before && row.round.postedAt > (before.mergedAt ?? before.stepAt);
      const ended = before && before.roundId !== id && (wentOut ? later : before.step === 'failed');
      return !before || ended ? [{ ...row, before }] : [];
    });
}

/** The newest round of each track of the ticket; undefined while one of its steps still waits for a thumbs up. */
function settledTracks({ deps }: PromotionContext, { gameId, ticket }: ReviewRound): ReviewRound[] | undefined {
  const { reviewRounds, olderReviewFeedback } = schema;
  const ofTicket = and(eq(reviewRounds.gameId, gameId), eq(reviewRounds.ticket, ticket));
  const rounds = deps.db
    .select({ round: reviewRounds, later: olderReviewFeedback.verdict })
    .from(reviewRounds)
    .leftJoin(olderReviewFeedback, eq(olderReviewFeedback.roundId, reviewRounds.id))
    // The review of a build that is out already is no step of the work.
    .where(and(ofTicket, ne(reviewRounds.track, 'prototype-publish')))
    .all()
    // Where two tracks wait at once, the answer to the one that is not the ticket's newest is kept beside its round.
    .map(({ round, later }) => ({ ...round, verdict: round.verdict ?? later }))
    .sort((a, b) => a.postedAt.localeCompare(b.postedAt) || a.round - b.round);
  const steps = new Map(rounds.map((round) => [`${round.track} ${round.phase}`, round]));
  if (![...steps.values()].every(isSettled)) return undefined;
  return [...new Map(rounds.map((round) => [round.track, round])).values()];
}

/** The track as it stands in the approved commit; undefined when that commit has none. */
async function trackOf(ctx: PromotionContext, repo: string, gamePath: string, round: ReviewRound) {
  const path = `${gameSourcePrefix(gamePath)}review/tracks/${round.track}.json`;
  const file = (await ctx
    .github('GET', `${reviewRepoPath(repo)}/contents/${path}?ref=${round.sha}`)
    .catch(async (error: Error) => {
      if (error.message !== 'github_review_http_404') throw error;
      // GitHub answers the same for a commit that its worker has not pushed yet: that one throws here, to look again.
      await ctx.github('GET', `${reviewRepoPath(repo)}/commits/${round.sha}`);
      return undefined;
    })) as { content?: string } | undefined;
  if (!file?.content) return undefined;
  const track = ReviewTrack.safeParse(JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')));
  return track.success && track.data.id === round.track ? track.data : undefined;
}

/** Why these rounds do not end the ticket's tracks; its pull request holds the work of all of them. */
async function notLast(ctx: PromotionContext, repo: string, gamePath: string, newest: ReviewRound[]) {
  for (const round of newest) {
    const track = await trackOf(ctx, repo, gamePath, round);
    if (track?.phases.at(-1)?.id !== round.phase) return track ? 'step_before_the_last' : 'no_track';
  }
  return undefined;
}

/** Queues each change of the chat whose last step was approved. */
export function createChatEdits(ctx: PromotionContext) {
  // A round and its commit never change, and a later round has an id of its own, so one look is enough.
  const earlier = new Set<string>();
  return async (): Promise<void> => {
    for (const { round, game, jobId, home, before } of approvedRounds(ctx)) {
      if (earlier.has(round.id) || !game.slug || !game.githubOwner || !game.githubRepo || game.githubPath === null)
        continue;
      if (home.toLowerCase() !== ticketRepo(ctx, game).toLowerCase()) continue;
      try {
        const newest = settledTracks(ctx, round);
        if (!newest) continue;
        const reason = await notLast(ctx, `${game.githubOwner}/${game.githubRepo}`, game.githubPath, newest);
        if (reason) {
          earlier.add(round.id);
          ctx.deps.log({ event: 'chat_edit_not_sent', gameId: game.id, ticket: round.ticket, reason });
          continue;
        }
        const at = new Date(ctx.now()).toISOString();
        if (before) dropPromotion(ctx.deps.db, before);
        addPromotion(ctx.deps.db, {
          ...{ jobId, roundId: round.id, gameId: game.id, ticket: round.ticket, sha: round.sha },
          ...{ step: 'queued', createdAt: at, stepAt: at },
        });
      } catch (error) {
        ctx.deps.log({
          event: 'chat_edit_look_error',
          gameId: game.id,
          ticket: round.ticket,
          error: (error as Error).message,
        });
      }
    }
  };
}
