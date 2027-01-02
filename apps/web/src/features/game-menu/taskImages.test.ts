import { expect, it } from 'vitest';
import { latestTaskImage, taskImageForCard, taskStill } from './taskImages';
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

it('shows the choice until a later request has a picture, an open request, then the newest work', () => {
  const card = (image: string | undefined, postedAt: string, imageKind?: 'clip') =>
    ({
      key: image,
      title: 'Trees',
      sub: '',
      image,
      imageKind,
      review: { kind: 'round', gameId: 'g', round: { postedAt } },
    }) as unknown as ReviewCard;
  const command = {
    key: 'c',
    title: 'Trees',
    sub: '',
    image: '/command.png',
    command: { opened_at: '2027-01-02T12:00:00Z' },
  } as unknown as ReviewCard;
  const [early, late] = [card('/early.png', '2027-01-02T08:00:00Z'), card('/late.png', '2027-01-02T10:00:00Z')];
  const chosen = { url: '/chosen.png', clip: false, from: 'chosen' as const, at: '2027-01-02T09:00:00Z' };
  const work = { url: '/work.png', clip: false };
  expect(taskStill(chosen, [early])).toBe('/chosen.png');
  expect(taskStill(chosen, [early, late])).toBe('/late.png');
  expect(taskStill(chosen, [late, command])).toBe('/command.png');
  /* A request without a still of its own replaces nothing. */
  expect(
    taskStill(chosen, [card(undefined, '2027-01-02T10:00:00Z'), card('/a.mp4', '2027-01-02T10:00:00Z', 'clip')]),
  ).toBe('/chosen.png');
  expect(taskStill(work, [early])).toBe('/early.png');
  expect(taskStill(work, [])).toBe('/work.png');
  expect(taskStill({ ...work, clip: true }, [])).toBeUndefined();
});
