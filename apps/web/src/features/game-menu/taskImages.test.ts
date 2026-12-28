import { expect, it } from 'vitest';
import { latestTaskImage, taskImageForCard } from './taskImages';
import type { ReviewCard } from './model';

const hash = (character: string) => `sha256:${character.repeat(64)}`;

it('selects the newest still or clip from the task work and ignores audio', () => {
  expect(
    latestTaskImage([
      { kind: 'image', blobId: hash('a'), capturedAt: '2026-01-01T00:00:00Z' },
      { kind: 'video', blobId: hash('b'), capturedAt: '2026-01-03T00:00:00Z' },
      { kind: 'audio', blobId: hash('c'), capturedAt: '2026-01-04T00:00:00Z' },
      { kind: 'image', blobId: hash('d'), capturedAt: '2026-01-02T00:00:00Z' },
    ]),
  ).toEqual({ url: `/blobs/sha256/${'b'.repeat(64)}`, clip: true });
});

// The approved board has each request's own picture: a task's newest one would make all its requests look the same.
it('shows what a request asks about, and the task’s newest work for one without a picture', () => {
  const card: ReviewCard = {
    key: 'g:1',
    title: 'Road',
    sub: 'Round 1',
    image: '/review.png',
    review: { kind: 'round', gameId: 'g', round: { id: 'r', ticket: '1', question: null, media: [] } },
  };
  const work = { url: '/newest.png', clip: true };
  expect(taskImageForCard(card, work)).toEqual({ url: '/review.png', clip: false });
  expect(taskImageForCard({ ...card, image: undefined }, work)).toBe(work);
});
