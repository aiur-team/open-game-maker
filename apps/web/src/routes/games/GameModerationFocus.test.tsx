import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GameModerationActions } from './GameModerationActions';
import type { GameSummary } from './types';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each(['delist', 'relist'] as const)(
  'keeps focus when a %s update arrives after confirmation closes',
  async (kind) => {
    const game: GameSummary = {
      id: 'game',
      title: 'Moon Garden',
      ownerId: 'someone-else',
      repo: null,
      createdAt: '2026-12-10T00:00:00Z',
      releaseState: 'coming_soon',
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const delisted = { ...game, delistedAt: '2026-12-12T00:00:00Z' };
    const initial = kind === 'delist' ? game : delisted;
    const updated = kind === 'delist' ? delisted : game;
    const initialLabel = kind === 'delist' ? 'Delist' : 'Relist';
    const updatedLabel = kind === 'delist' ? 'Relist' : 'Delist';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(updated)),
    );
    const actions = (record: GameSummary) => (
      <QueryClientProvider client={client}>
        <GameModerationActions game={record} scope={{ userId: 'moderator', sessionId: 'session' }} />
      </QueryClientProvider>
    );
    const { rerender } = render(actions(initial));
    const listing = screen.getByRole('button', { name: initialLabel });
    listing.focus();
    fireEvent.click(listing);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(listing).toHaveFocus();

    fireEvent.click(listing);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Flag abuse' })).toHaveFocus());
    rerender(actions(updated));
    const nextListing = screen.getByRole('button', { name: updatedLabel });
    expect(nextListing).toBeVisible();
    expect(screen.getByRole('button', { name: 'Flag abuse' })).toHaveFocus();
    nextListing.focus();
    fireEvent.click(nextListing);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(nextListing).toHaveFocus();
  },
);
