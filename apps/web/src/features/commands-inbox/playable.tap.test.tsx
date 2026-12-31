import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';

import { advance, fallSpeedCommand, mounts, openSlowOption, ready } from './playable-test-fixture';

it('keeps the still of a playable option until the game shows, from one tap', async () => {
  const command = fallSpeedCommand();
  command.options[0] = {
    ...command.options[0]!,
    media: { url: 'https://media.example.test/s.png', width: 4, height: 3 },
  };
  await openSlowOption(command);
  await advance(0);
  const picture = screen.getByRole('dialog').querySelector('.review-play-picture')!;
  expect(mounts).toHaveLength(1);
  expect(picture.querySelector('img')).toHaveAttribute('src', 'https://media.example.test/s.png');
  expect(picture).not.toHaveClass('lifted');
  expect(screen.getByRole('status', { name: 'Loading game' })).toBeInTheDocument();

  ready(0);
  await advance(2_000);
  expect(picture).toHaveClass('lifted');
  expect(screen.queryByRole('status', { name: 'Loading game' })).toBeNull();
});
