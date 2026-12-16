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
  ).toMatchObject({ url: `/blobs/sha256/${'b'.repeat(64)}`, clip: true, at: '2026-01-03T00:00:00Z' });
});

it('prefers the newer task work over the review still and retains the newer review when appropriate', () => {
  const card: ReviewCard = {
    key: 'g:1',
    title: 'Road',
    sub: 'Round 1',
    image: '/review.png',
    imageAt: '2026-01-02T00:00:00Z',
    review: { kind: 'round', gameId: 'g', round: { id: 'r', ticket: '1', question: null, media: [] } },
  };
  expect(taskImageForCard(card, { url: '/new.png', clip: false, at: '2026-01-03T00:00:00Z' })?.url).toBe('/new.png');
  expect(taskImageForCard(card, { url: '/old.png', clip: false, at: '2026-01-01T00:00:00Z' })?.url).toBe('/review.png');
  expect(taskImageForCard({ ...card, image: undefined }, undefined)).toBeUndefined();
});
