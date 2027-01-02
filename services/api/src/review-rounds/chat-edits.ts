import { ReviewTrack, gameSourcePrefix } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq, gte, isNull, notInArray, sql } from 'drizzle-orm';

import { reviewRepoPath } from './github.js';
import { ticketRepo } from './landing.js';
import type { PromotionContext } from './promotion-github.js';
import { addPromotion, APPROVAL_WINDOW_MS, dropPromotion, readPromotion } from './promotion-store.js';
import { latestRoundForTicket, type ReviewRound } from './store.js';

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
      // A newer approval starts over where the one before could not go live.
      return !before || (before.step === 'failed' && before.roundId !== id) ? [{ ...row, before }] : [];
    });
}

/** The track as it stands in the approved commit; undefined when that commit has none. */
async function trackOf(ctx: PromotionContext, repo: string, gamePath: string, round: ReviewRound) {
  const path = `${gameSourcePrefix(gamePath)}review/tracks/${round.track}.json`;
  const file = (await ctx
    .github('GET', `${reviewRepoPath(repo)}/contents/${path}?ref=${round.sha}`)
    .catch((error: Error) => {
      if (error.message === 'github_review_http_404') return undefined;
      throw error;
    })) as { content?: string } | undefined;
  if (!file?.content) return undefined;
  const track = ReviewTrack.safeParse(JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')));
  return track.success && track.data.id === round.track ? track.data : undefined;
}

/** Queues each change of the chat whose last step was approved. */
export function createChatEdits(ctx: PromotionContext) {
  // A round and its commit never change, so one look at its track is enough.
  const earlier = new Set<string>();
  return async (): Promise<void> => {
    for (const { round, game, jobId, home, before } of approvedRounds(ctx)) {
      if (earlier.has(round.id) || !game.slug || !game.githubOwner || !game.githubRepo || game.githubPath === null)
        continue;
      if (home.toLowerCase() !== ticketRepo(ctx, game).toLowerCase()) continue;
      try {
        const track = await trackOf(ctx, `${game.githubOwner}/${game.githubRepo}`, game.githubPath, round);
        if (track?.phases.at(-1)?.id !== round.phase) {
          earlier.add(round.id);
          const reason = track ? 'step_before_the_last' : 'no_track';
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
