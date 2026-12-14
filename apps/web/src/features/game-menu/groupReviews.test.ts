import { expect, it } from 'vitest';
import { groupReviews } from './groupReviews';
import type { ReviewCard } from './model';

it('joins a ticket’s rounds in newest-first order without joining another ticket', () => {
  const card = (id: string, ticket: string, postedAt: string): ReviewCard => ({
    key: id,
    title: id,
    sub: 'Review',
    review: { kind: 'round', gameId: 'g', round: { id, ticket, postedAt, question: id, media: [] } },
  });
  expect(
    groupReviews([
      card('old', '1', '2026-01-01'),
      card('other', '2', '2026-01-02'),
      card('new', '1', '2026-01-03'),
    ]).map(({ card: item, position }) => [item.key, position]),
  ).toEqual([
    ['new', 'first'],
    ['old', 'last'],
    ['other', undefined],
  ]);
});
