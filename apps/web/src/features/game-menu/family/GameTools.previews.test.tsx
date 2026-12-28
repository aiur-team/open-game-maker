import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { CogTools } from './GameTools';

vi.mock('../../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'player' } } }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const buildId = 'preview-00000000-0000-4000-8000-000000000001';

function renderCog(previews: unknown[], managementTools = false) {
  const fetch = vi.fn(async (input: RequestInfo | URL) =>
    Response.json(
      String(input).endsWith('/games/g1/previews')
        ? { previews }
        : /* The tiles stay behind the Versions window, and they ask who this is. */
          String(input).endsWith('/me')
          ? { user: { id: 'player' }, capability: 'player', platformRole: 'none' }
          : {},
    ),
  );
  vi.stubGlobal('fetch', fetch);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <CogTools
          game={{ id: 'g1', ownerId: 'owner' }}
          managementTools={managementTools}
          showForks
          onEscape={() => {}}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return fetch;
}

// Kevin 2026-12-17: "previews should be visible in the versions menu", to whoever has play access to the game.
it('shows a player the game previews under Versions, each opening its preview build', async () => {
  renderCog([{ ticket: '12', buildId, createdAt: '2026-12-16T12:00:00.000Z', title: 'Boss arena' }]);

  fireEvent.click(await screen.findByRole('button', { name: /Versions/u }, { timeout: 5000 }));

  expect(await screen.findByText('Boss arena')).toBeVisible();
  const play = screen.getByRole('link', { description: /Boss arena/u });
  expect(play).toHaveAttribute('href', `/g/g1/review-play-test?build=${buildId}&preview=12`);
  expect(screen.queryByText('Main')).toBeNull();
});

it('leaves Versions out for a player when the game has no previews', async () => {
  const fetch = renderCog([]);

  expect(await screen.findByRole('button', { name: /Forks/u })).toBeVisible();
  await waitFor(() => expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/games/g1/previews'))).toBe(true));
  await act(async () => {});
  expect(screen.queryByRole('button', { name: /Versions/u })).toBeNull();
});

it('lists previews in the maker Versions menu too', async () => {
  renderCog([{ ticket: '12', buildId, createdAt: '2026-12-16T12:00:00.000Z', title: 'Boss arena' }], true);

  fireEvent.click(await screen.findByRole('button', { name: /Versions/u }));
  fireEvent.click(await screen.findByRole('button', { name: /Previews/u }));

  const play = await screen.findByRole('link', { description: /Boss arena/u });
  expect(play).toHaveAttribute('href', `/g/g1/review-play-test?build=${buildId}&preview=12`);
});
