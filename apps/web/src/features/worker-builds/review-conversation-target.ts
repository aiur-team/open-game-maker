import type { ReviewCommand } from './review-command';
import type { SentReview } from './useAnsweredReviews';
import type { WorkerReview } from './useWorkerReviews';
import { rememberPreviewHistory } from './preview-history';
import type { GlassReplyQuote } from '../../components/glass/GlassReviewThread';

export type RecentTicketAnswer = (
  | { kind: 'command'; command: ReviewCommand; review: SentReview; at: string; previousLedgerIds?: string[] }
  | { kind: 'round' | 'preview'; id: string; title: string; choice: string; at?: string }
) & { sessionId?: string };

export type ConversationTarget = (
  | { gameId: string; ticket: string; title: string }
  | { source: 'core'; daemon?: 'pc'; ticket: string; title: string }
) & { recentAnswer?: RecentTicketAnswer; reviewKey?: string; replyTo?: GlassReplyQuote };

/** Which task a target is, whatever it is called or opened for. */
export const conversationKey = (target: ConversationTarget) =>
  JSON.stringify(['source' in target ? `core:${target.daemon ?? 'core'}` : target.gameId, target.ticket]);

export function commandConversation(
  command: ReviewCommand,
  review: SentReview,
  sessionId?: string,
): ConversationTarget | undefined {
  if (!command.ticket) return undefined;
  const recentAnswer = { kind: 'command' as const, command, review, at: new Date().toISOString(), sessionId };
  return 'source' in command
    ? { source: 'core', daemon: command.daemon, ticket: command.ticket, title: command.title, recentAnswer }
    : { gameId: command.game_id, ticket: command.ticket, title: command.title, recentAnswer };
}

export function recentReviewAnswer(review: WorkerReview, choice: string, sessionId?: string): RecentTicketAnswer {
  const ticket = review.kind === 'standalone-preview' ? review.preview.ticket : review.round.ticket;
  return {
    kind: review.kind === 'standalone-preview' ? 'preview' : 'round',
    id: review.kind === 'standalone-preview' ? review.preview.buildId : review.round.id,
    title:
      review.kind === 'standalone-preview'
        ? (review.preview.title ?? `Task ${ticket}`)
        : (review.round.question ?? `Task ${ticket}`),
    choice,
    at: new Date().toISOString(),
    sessionId,
  };
}

export function reviewConversation(
  review: WorkerReview,
  choice?: string,
  sessionId?: string,
  creatorId?: string,
): ConversationTarget {
  const ticket = review.kind === 'standalone-preview' ? review.preview.ticket : review.round.ticket;
  const recentAnswer = choice ? recentReviewAnswer(review, choice, sessionId) : undefined;
  if (creatorId && recentAnswer?.kind === 'preview')
    rememberPreviewHistory(creatorId, sessionId, review.gameId, ticket, recentAnswer);
  return {
    gameId: review.gameId,
    ticket,
    title: review.kind === 'standalone-preview' ? (review.preview.title ?? `Task ${ticket}`) : `Task ${ticket}`,
    ...(recentAnswer ? { recentAnswer } : {}),
  };
}
