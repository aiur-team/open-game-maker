import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { rawControls } from '../../../test/library-controls';

import { PublishSection } from './PublishSection';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubGame(game: object) {
  const fetcher = vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(
    async () => new Response(JSON.stringify(game), { headers: { 'content-type': 'application/json' } }),
  );
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}

function renderSection() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <PublishSection gameId="g1" builds={[]} readOnly={false} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// The greyed "Coming Soon" button under Play moved here (Kevin, 2026-11-29): it puts a Coming soon card on home.
it('turns the Coming soon card on home on for a release manager', async () => {
  const fetcher = stubGame({ id: 'g1', canManageRelease: true, releaseState: 'released', repoVisibility: 'private' });
  renderSection();
  const card = await screen.findByRole('switch', { name: 'Coming soon card' });
  expect(card).toHaveAttribute('aria-checked', 'false');
  fireEvent.click(card);
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining('/games/g1'),
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ releaseState: 'coming_soon', preserveVisibility: true }),
      }),
    ),
  );
  expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
});

it('hides the card switch from someone who cannot manage releases', async () => {
  stubGame({ id: 'g1', canManageRelease: false, releaseState: 'released', repoVisibility: 'private' });
  renderSection();
  expect(await screen.findByRole('button', { name: /Releases/ })).toBeVisible();
  expect(screen.queryByRole('switch')).toBeNull();
});

// Core #2423: Publish, the Coming soon row and the Releases row come from the UI library.
it('builds the publish rows from the UI library', async () => {
  stubGame({ id: 'g1', canManageRelease: true, releaseState: 'released', repoVisibility: 'private' });
  renderSection();
  const card = await screen.findByRole('switch', { name: 'Coming soon card' });
  expect(card.closest('.ogm-glass-row')).not.toBeNull();
  expect(screen.getByText('Coming soon')).toHaveClass('ogm-glass-tag');
  expect(screen.getByRole('button', { name: /Releases/ })).toHaveClass('ogm-glass-menu-item');
  expect(screen.getByRole('button', { name: 'Publish' })).toHaveClass('ogm-glass-button', 'ogm-tone-go');
  expect(rawControls()).toEqual([]);
});
