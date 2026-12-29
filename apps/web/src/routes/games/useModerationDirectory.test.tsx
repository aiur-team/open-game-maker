import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { GameMenuProvider } from '../../app/GameMenu';
import { GamesScreen } from './GamesScreen';
import type { GameSummary } from './types';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'viewer' }, session: { id: 'session' } } }),
}));
vi.mock('./RequestButton', () => ({ RequestButton: () => null }));
vi.mock('../../lib/sound', () => ({ set: vi.fn(), getVolume: () => 1, status: () => 'on', onChange: () => () => {} }));

const directoryPath = '/api/v1/admin/games?includeDelisted=1';
const game: GameSummary = {
  id: 'game',
  title: 'Moon Garden',
  ownerId: 'viewer',
  repo: null,
  createdAt: '2026-12-10T00:00:00Z',
  canPlay: true,
  canEdit: true,
  releaseState: 'released',
};

function renderGames({
  capability,
  platformRole,
  directoryResponse,
  workResponse = () => Response.json({ error: 'not_found' }, { status: 404 }),
  entry = '/all',
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
}: {
  capability: 'creator' | 'player';
  platformRole: 'admin' | 'maintainer' | 'qa' | 'none';
  directoryResponse?: () => Response;
  workResponse?: () => Response;
  entry?: string;
  client?: QueryClient;
}) {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path === '/api/v1/me') return Response.json({ user: { id: 'viewer' }, capability, platformRole });
    if (path === '/api/v1/games') return Response.json({ games: [game] });
    if (path === directoryPath) return directoryResponse ? directoryResponse() : Response.json({ games: [] });
    if (path.includes('/api/v1/jobs') || path.endsWith('/branches')) return workResponse();
    return Response.json({});
  });
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false })),
  );
  vi.stubGlobal('scrollTo', vi.fn());
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <GameMenuProvider>
          <GamesScreen />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { fetcher, client, ...view };
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('keeps the pencil and New game, without a retry line, when an admin host answers 404 not_found', async () => {
  const { fetcher, client, unmount } = renderGames({
    capability: 'creator',
    platformRole: 'admin',
    directoryResponse: () => Response.json({ error: 'not_found' }, { status: 404 }),
  });

  expect(await screen.findByRole('button', { name: 'Moon Garden' })).toBeVisible();
  await waitFor(() => expect(fetcher.mock.calls.filter(([path]) => path === directoryPath)).toHaveLength(1));
  expect(await screen.findByRole('button', { name: 'New game' })).toBeVisible();
  expect(screen.queryByText('Couldn’t refresh delisted games.')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();

  unmount();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/all?spotlight=game']}>
        <GameMenuProvider>
          <GamesScreen />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('region', { name: 'Moon Garden spotlight' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled();
  expect(await screen.findByRole('button', { name: 'Edit' })).toBeEnabled();
  expect(screen.queryByText('Couldn’t refresh delisted games.')).not.toBeInTheDocument();
  expect(fetcher.mock.calls.filter(([path]) => path === directoryPath)).toHaveLength(1);
});

it('shows the retry line when the admin directory fails with 500', async () => {
  const { fetcher } = renderGames({
    capability: 'creator',
    platformRole: 'admin',
    directoryResponse: () => new Response(null, { status: 500 }),
  });

  expect(await screen.findByRole('button', { name: 'Moon Garden' })).toBeVisible();
  expect(await screen.findByText('Couldn’t refresh delisted games.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'New game' })).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(fetcher.mock.calls.filter(([path]) => path === directoryPath)).toHaveLength(2));
});

it.each([
  ['an administrator', 'admin'],
  ['a maker', 'none'],
] as const)('tells %s once that editing is away, keeps the pencil and asks again', async (_who, platformRole) => {
  let away = true;
  const answer = (json: object) => () =>
    away ? Response.json({ error: 'studio_unavailable' }, { status: 503 }) : Response.json(json);
  renderGames({
    capability: 'creator',
    platformRole,
    entry: '/all?spotlight=game',
    directoryResponse: answer({ games: [] }),
    workResponse: answer({ jobs: [], branches: [] }),
  });

  expect(await screen.findByText('Editing isn’t available right now.')).toBeVisible();
  expect(await screen.findByRole('button', { name: 'Edit' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled();
  await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(1));

  away = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
});

it('shows the retry line when a 404 does not carry error not_found', async () => {
  renderGames({
    capability: 'creator',
    platformRole: 'admin',
    directoryResponse: () => Response.json({ error: 'unexpected' }, { status: 404 }),
  });

  expect(await screen.findByRole('button', { name: 'Moon Garden' })).toBeVisible();
  expect(await screen.findByText('Couldn’t refresh delisted games.')).toBeVisible();
});

it('does not request the moderation directory for a player', async () => {
  const { fetcher } = renderGames({
    capability: 'player',
    platformRole: 'none',
  });

  expect(await screen.findByRole('button', { name: 'Moon Garden' })).toBeVisible();
  expect(screen.queryByText('Couldn’t refresh delisted games.')).not.toBeInTheDocument();
  expect(fetcher).not.toHaveBeenCalledWith(directoryPath, expect.anything());
});
