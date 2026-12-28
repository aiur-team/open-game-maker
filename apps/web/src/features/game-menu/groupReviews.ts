import type { ReviewCard } from './model';

/** Keep rounds for one ticket adjacent, with the newest first. */
export function groupReviews(cards: readonly ReviewCard[]): ReviewCard[] {
  const groups = new Map<string, ReviewCard[]>();
  for (const card of cards) {
    const review = 'review' in card ? card.review : undefined;
    const ticket = review && (review.kind === 'standalone-preview' ? review.preview.ticket : review.round.ticket);
    const key = review ? `review:${review.gameId}:${ticket}` : `other:${card.key}`;
    const group = groups.get(key) ?? [];
    group.push(card);
    groups.set(key, group);
  }
  return [...groups.values()].flatMap((group) => {
    const date = (card: ReviewCard) => {
      if (!('review' in card)) return 0;
      const review = card.review;
      return (
        Date.parse(review.kind === 'standalone-preview' ? review.preview.createdAt : (review.round.postedAt ?? '')) || 0
      );
    };
    return group.sort((a, b) => date(b) - date(a));
  });
}
