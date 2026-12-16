import { fireEvent, render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ReviewThumbnail } from './ReviewThumbnail';
import { reviewCards } from './model';
import type { ReviewCommand } from '../worker-builds/review-command';

it('falls back to the game cover when review media fails to load', () => {
  const { container } = render(
    <ReviewThumbnail
      cover="/cover.png"
      card={{
        key: 'r',
        title: 'Ready?',
        sub: 'Round 1',
        image: '/missing.png',
        review: {
          kind: 'round',
          gameId: 'g',
          round: { id: 'r', ticket: '1', question: 'Ready?', media: [{ kind: 'still', url: '/missing.png' }] },
        },
      }}
    />,
  );
  const image = container.querySelector('img[src="/missing.png"]');
  expect(image).not.toBeNull();
  fireEvent.error(image!);
  expect(container.querySelector('img[src="/missing.png"]')).toBeNull();
  expect(container.querySelector('img[src="/cover.png"]')).not.toBeNull();
  expect(container.querySelector('.studio-review-thumb .icon')).toBeNull();
  fireEvent.error(container.querySelector('img[src="/cover.png"]')!);
  expect(container.querySelector('.studio-review-thumb .icon')).not.toBeNull();
});

it('uses the latest work still or clip before the game cover', () => {
  const [card] = reviewCards(
    [
      {
        kind: 'round',
        gameId: 'g',
        round: {
          id: 'r',
          ticket: '1',
          question: 'Ready?',
          media: [
            { kind: 'still', url: '/old.png', meta: { kind: 'in-game capture', created_at: '2026-01-01T00:00:00Z' } },
            { kind: 'clip', url: '/new.mp4', meta: { kind: 'in-game capture', created_at: '2026-01-02T00:00:00Z' } },
            {
              kind: 'still',
              url: '/target.png',
              role: 'target',
              meta: { kind: 'in-game capture', created_at: '2026-01-03T00:00:00Z' },
            },
          ],
        },
      },
    ],
    [],
    [],
  );
  expect(card?.image).toBe('/new.mp4');
  const { container } = render(<ReviewThumbnail card={card!} cover="/cover.png" />);
  expect(container.querySelector('video[src="/new.mp4"]')).not.toBeNull();
  fireEvent.error(container.querySelector('video')!);
  expect(container.querySelector('img[src="/cover.png"]')).not.toBeNull();
});

it('uses a command clip frame when no poster is supplied', () => {
  const command = {
    game_id: 'g',
    game_title: 'Game',
    decision_id: 'd',
    ticket: '1',
    question: 'Ready?',
    options: [{ id: 'a', label: 'A', media: { kind: 'video', url: '/work.mp4', width: 10, height: 10 } }],
  } as ReviewCommand;
  const [card] = reviewCards([], [command], []);
  const { container } = render(<ReviewThumbnail card={card!} cover="/cover.png" />);
  expect(container.querySelector('video[src="/work.mp4"]')).not.toBeNull();
});
