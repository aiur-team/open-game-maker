import { fireEvent, render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ReviewThumbnail } from './ReviewThumbnail';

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
});
