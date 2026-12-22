import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { CatalogueScreen } from './CatalogueScreen';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('marks the catalogue thumbnail only when it is a coming-soon logo', async () => {
  for (const [releaseState, cover, marked] of [
    ['coming_soon', undefined, true],
    ['coming_soon', '/cover.webp', false],
    ['released', undefined, false],
  ] as const) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/v1/games/game') {
          return Response.json({
            id: 'game',
            title: 'Goblin Cellar',
            canEdit: true,
            releaseState,
            coverUrl: cover,
            logoUrl: '/logo.webp',
          });
        }
        if (url.endsWith('/allowlist')) return Response.json({ assets: [] });
        if (url.endsWith('/browser'))
          return Response.json({ categories: [], assets: [], trail: [], packs: {}, nextCursor: null });
        return Response.json(url.endsWith('/packs') ? { packs: [] } : []);
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/all/catalogue?game=game']}>
          <CatalogueScreen />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const game = await screen.findByText('Goblin Cellar');
    const image = game.closest('.asset-browser-game')?.querySelector('img');
    expect(image).toHaveAttribute('src', cover ?? '/logo.webp');
    expect(image?.parentElement?.hasAttribute('data-coming-soon-logo')).toBe(marked);
    cleanup();
  }
});
