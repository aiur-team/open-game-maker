import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { FlagForGame } from './FlagForGame';

afterEach(cleanup);

it('marks only a coming-soon logo fallback in the game picker', () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(['games'], {
    games: [
      { id: 'soon-logo', title: 'Soon logo', canEdit: true, releaseState: 'coming_soon', logoUrl: '/soon.webp' },
      {
        id: 'soon-cover',
        title: 'Soon cover',
        canEdit: true,
        releaseState: 'coming_soon',
        logoUrl: '/soon.webp',
        coverUrl: '/cover.webp',
      },
      { id: 'released', title: 'Released logo', canEdit: true, releaseState: 'released', logoUrl: '/released.webp' },
    ],
  });
  render(
    <QueryClientProvider client={client}>
      <FlagForGame asset={{ id: 'a', title: 'Sword', pack: 'Pack' }} onClose={vi.fn()} />
    </QueryClientProvider>,
  );

  const image = (name: string) => screen.getByRole('button', { name }).querySelector('img');
  expect(image('Soon logo')).toHaveAttribute('data-coming-soon-logo');
  expect(image('Soon cover')).toHaveAttribute('src', '/cover.webp');
  expect(image('Soon cover')).not.toHaveAttribute('data-coming-soon-logo');
  expect(image('Released logo')).not.toHaveAttribute('data-coming-soon-logo');
});
