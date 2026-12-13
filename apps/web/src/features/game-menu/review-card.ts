import { commandSource, targetSource } from '../worker-builds/review-command';
import type { ReviewCard } from './model';
import { reviewAge } from './review-age';

export function reviewCardAge(card: ReviewCard, now: number): string | undefined {
  const postedAt =
    'review' in card
      ? card.review.kind === 'standalone-preview'
        ? card.review.preview.createdAt
        : card.review.round.postedAt
      : 'command' in card
        ? card.command.opened_at
        : undefined;
  return reviewAge(postedAt, now);
}

export function cardGame(card: ReviewCard): string {
  if ('review' in card) return card.review.gameId;
  if ('command' in card) return commandSource(card.command);
  return targetSource(card.target);
}

export function reviewCardLabel(card: ReviewCard, now: number): string {
  const ticket =
    'review' in card
      ? card.review.kind === 'standalone-preview'
        ? card.review.preview.ticket
        : card.review.round.ticket
      : 'command' in card
        ? card.command.ticket
        : card.target.ticket;
  const age = reviewCardAge(card, now);
  return [card.title, card.sub, ticket ? `ticket ${ticket}` : undefined, age ? `waiting ${age}` : undefined]
    .filter(Boolean)
    .join(', ');
}
