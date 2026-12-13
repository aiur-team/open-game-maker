import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryRouter, MemoryRouter, useLocation, useNavigate, type InitialEntry } from 'react-router';

import { commandFixture } from '../../features/commands-inbox/fixtures';
import { App } from '../../app/App';
import { ApiError } from '../../lib/api/client';
import { GameMenuProvider, useGameMenu } from '../../app/GameMenu';
import { queryClient } from '../../app/query';
import { refreshReleaseData, releaseKeys } from '../game/releases/api';
import { route as gameRoute } from '../game/route';
import { GamesScreen } from './GamesScreen';
import { clearGamesDenial, denyGames } from './gamesCache';
import { startTrailer } from './trailerVideo';
import type { GameSummary, JobView } from './types';

const session = vi.hoisted(() => ({
  userId: undefined as string | undefined,
  capability: 'creator' as 'creator' | 'player',
  attested: true,
  meError: false,
  meFetching: false,
  meDataMissing: false,
  meUserId: null as string | null,
  realAccount: false,
  meErrorValue: null as Error | null,
  sessionId: 'session-1',
  refetch: vi.fn(),
}));
vi.mock('../../lib/api/capability', () => ({
  useCreatorCapability: () => session.capability === 'creator',
  useCapability: () => ({ data: { capability: session.capability }, isPending: false }),
}));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({
    data: session.userId ? { user: { id: session.userId }, session: { id: session.sessionId } } : undefined,
  }),
}));
vi.mock('../admin/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../admin/api')>();
  return {
    ...actual,
    useAdminMe: (enabled?: boolean) =>
      session.realAccount
        ? actual.useAdminMe(enabled)
        : {
            attested: session.attested,
            isError: session.meError,
            isFetching: session.meFetching,
            error: session.meErrorValue,
            refetch: session.refetch,
            data:
              session.userId && !session.meDataMissing
                ? {
                    user: { id: session.meUserId ?? session.userId },
                    capability: session.capability,
                    platformRole: 'none',
                  }
                : undefined,
          },
  };
});
const music = vi.hoisted(() => ({ set: vi.fn() }));
vi.mock('../../lib/sound', () => ({
  set: music.set,
  getVolume: () => 1,
  status: () => 'on',
  onChange: () => () => {},
}));

const games = [
  {
    id: 'g_1',
    canEdit: true,
    title: 'Midnight Crumbs',
    ownerId: 'u_1',
    repo: null,
    coverUrl: null,
    publishedReleaseId: null,
    tagline: 'A cozy midnight adventure',
    choices: { genre: ['adventure'], vibe: ['cozy', 'creepy'] },
    createdAt: '2026-11-01T05:00:00Z',
    updatedAt: '2026-11-01T05:10:00Z',
  },
  {
    id: 'g_2',
    canEdit: true,
    title: 'Goblin Cellar',
    ownerId: 'u_1',
    repo: { owner: 'its-everdred', name: 'goblin-cellar', url: 'https://example.test/goblin-cellar' },
    coverUrl: 'https://example.test/goblin.png',
    publishedReleaseId: 'r_7',
    choices: { genre: ['rpg', 'roguelike'] },
    createdAt: '2026-10-20T00:00:00Z',
    updatedAt: '2026-10-30T00:00:00Z',
  },
  {
    id: 'g_3',
    canEdit: true,
    title: 'Sky Delivery',
    ownerId: 'u_1',
    repo: null,
    coverUrl: null,
    publishedReleaseId: null,
    choices: {},
    createdAt: '2026-10-25T00:00:00Z',
    updatedAt: '2026-10-25T00:00:00Z',
  },
];

let gamesResponse: GameSummary[] = games;
let exportBuildId: string | undefined;

const jobs: JobView[] = [
  {
    id: 'j_1',
    gameId: 'g_1',
    kind: 'new_game',
    state: 'running',
    friendlyState: 'Building',
    progressPercent: 40,
  },
];

let jobsResponse = jobs;
let commandsResponse: unknown[] = [];

const branches = [
  {
    id: 'main',
    gameId: 'g_2',
    name: 'main',
    gitRef: 'main',
    forkPoint: null,
    headRev: 40,
    latestBuildId: 'b_13',
    status: 'active',
    createdBy: 'u_1',
    createdAt: '2026-10-20T00:00:00Z',
  },
];

// Auto-selection waits for a layout measurement and a data round trip; jsdom needs more than the 1s default when CI
// runs the suites in parallel.
const AUTO_SELECT = { timeout: 3_000 } as const;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function LocationProbe() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <button data-testid="history-back" onClick={() => navigate(-1)}>
        Back
      </button>
      <button data-testid="history-forward" onClick={() => navigate(1)}>
        Forward
      </button>
      <output data-testid="location">{`${location.pathname}${location.search}`}</output>
      <output data-testid="location-state">{JSON.stringify(location.state ?? null)}</output>
    </>
  );
}

function MenuProbe() {
  const { controls } = useGameMenu();
  return (
    <>
      {controls?.actions.map((action) => (
        <button key={action.id} type="button" onClick={action.onSelect}>
          {action.label}
        </button>
      ))}
    </>
  );
}

function renderGames(
  entry: InitialEntry | InitialEntry[] = '/all',
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  props: Parameters<typeof GamesScreen>[0] = {},
) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={Array.isArray(entry) ? entry : [entry]}>
        <GameMenuProvider>
          <GamesScreen {...props} />
          <LocationProbe />
          <MenuProbe />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function setGridColumns(columns: number) {
  const original = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudoElement) => {
    const styles = original(element, pseudoElement);
    if (!element.classList.contains('games-grid')) return styles;
    return new Proxy(styles, {
      get(target, property, receiver) {
        if (property === 'gridTemplateColumns') return Array.from({ length: columns }, () => '320px').join(' ');
        return Reflect.get(target, property, receiver);
      },
    });
  });
}

beforeEach(() => {
  for (const userId of ['u_1', 'u_2', 'user-1']) {
    clearGamesDenial(userId, 'creator');
    clearGamesDenial(userId, 'player');
  }
  music.set.mockClear();
  session.userId = 'u_1';
  session.capability = 'creator';
  session.attested = true;
  session.meError = false;
  session.meFetching = false;
  session.meDataMissing = false;
  session.meUserId = null;
  session.realAccount = false;
  session.meErrorValue = null;
  session.sessionId = 'session-1';
  session.refetch.mockClear();
  localStorage.clear();
  gamesResponse = games;
  exportBuildId = undefined;
  jobsResponse = jobs;
  commandsResponse = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/v1/games/g_2') && init?.method === 'PATCH') {
        const preference = JSON.parse(String(init.body)) as Record<string, unknown>;
        gamesResponse = gamesResponse.map((game) => (game.id === 'g_2' ? { ...game, ...preference } : game));
        return json(gamesResponse.find((game) => game.id === 'g_2'));
      }
      if (url.endsWith('/api/v1/games')) return json({ games: gamesResponse });
      if (url.endsWith('/api/v1/games/g_2')) return json({ ...games[1], exportBuildId });
      if (url.includes('/api/v1/jobs')) return json({ jobs: jobsResponse });
      if (url.endsWith('/commands')) return json({ commands: commandsResponse });
      if (url.endsWith('/api/v1/games/g_2/branches')) return json({ branches });
      if (url.includes('/branches')) return json({ error: 'not_found' }, 404);
      return json({ error: 'unexpected' }, 500);
    }),
  );
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false })),
  );
});

it('does not show a cached creator library while the account role is being verified', () => {
  session.attested = false;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['games', 'u_1', 'creator'], games);
  renderGames('/all', client);
  expect(screen.queryByRole('button', { name: 'New game' })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Goblin Cellar:/ })).toBeNull();
});

it('hides creation and editing for a player while leaving play available', async () => {
  session.capability = 'player';
  gamesResponse = games.map((game) => ({ ...game, canEdit: false }));
  renderGames('/all?spotlight=g_2');
  expect(await screen.findByRole('button', { name: 'Play Goblin Cellar' }, { timeout: 20_000 })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Edit Goblin Cellar' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Close game' }));
  expect(screen.queryByRole('button', { name: 'New game' })).toBeNull();
});

it('opens handheld export before play through the game settings cog for an eligible player', async () => {
  session.userId = 'u_2';
  session.capability = 'player';
  gamesResponse = games.map((game) => ({ ...game, canEdit: false }));
  exportBuildId = 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ';
  const fetchGame = globalThis.fetch;
  let exportRequest: AbortSignal | null | undefined;
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes('/exports/compat')) {
      exportRequest = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        exportRequest?.addEventListener('abort', () => reject(exportRequest?.reason), { once: true });
      });
    }
    return fetchGame(input, init);
  });
  renderGames(['/all', '/all?spotlight=g_2']);

  const settings = await screen.findByRole('button', { name: 'Goblin Cellar settings' });
  const close = screen.getByRole('button', { name: 'Close game' });
  close.focus();
  fireEvent.keyDown(close, { key: 'ArrowRight' });
  expect(screen.getByRole('button', { name: 'Play Goblin Cellar' })).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
  expect(settings).toHaveFocus();
  fireEvent.keyDown(settings, { key: 'Enter' });
  const download = screen.getByRole('button', { name: 'Download' });
  expect(download).toHaveFocus();
  for (const tool of ['Activity', 'Versions', 'Variants', 'Access']) {
    expect(screen.queryByRole('button', { name: tool })).not.toBeInTheDocument();
  }
  fireEvent.keyDown(download, { key: 'Enter' });
  expect(screen.getByRole('dialog', { name: 'Play on a handheld' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Miyoo Mini Flip' })).toHaveFocus();
  expect(screen.getByTestId('location')).toHaveTextContent('/all?spotlight=g_2');

  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(screen.queryByRole('dialog', { name: 'Play on a handheld' })).not.toBeInTheDocument();
  expect(download).toHaveFocus();

  fireEvent.click(download);
  fireEvent.click(screen.getByRole('button', { name: 'Miyoo Mini Flip' }));
  expect(exportRequest?.aborted).toBe(false);
  fireEvent.click(screen.getByTestId('history-back'));
  expect(screen.getByTestId('location')).toHaveTextContent(/^\/all$/u);
  expect(screen.queryByRole('dialog', { name: 'Play on a handheld' })).not.toBeInTheDocument();
  expect(exportRequest?.aborted).toBe(true);
  fireEvent.click(screen.getByTestId('history-forward'));
  expect(await screen.findByRole('button', { name: 'Goblin Cellar settings' })).toBeVisible();
  expect(screen.queryByRole('dialog', { name: 'Play on a handheld' })).not.toBeInTheDocument();
  expect(document.activeElement).not.toBe(document.body);
});

it('keeps a pending export through temporary refresh failures and restores focus when the export closes', async () => {
  session.userId = 'u_2';
  session.capability = 'player';
  exportBuildId = 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ';
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const originalFetch = vi.mocked(fetch).getMockImplementation()!;
  let detailsStatus = 200;
  let exportSignal: AbortSignal | null | undefined;
  vi.mocked(fetch).mockImplementation((input, init) => {
    const url = String(input);
    if (url.endsWith('/api/v1/games/g_2') && detailsStatus !== 200) {
      return Promise.resolve(json({ error: 'unavailable' }, detailsStatus));
    }
    if (url.includes('/exports/compat')) {
      exportSignal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        exportSignal?.addEventListener('abort', () => reject(exportSignal?.reason), { once: true });
      });
    }
    return originalFetch(input, init);
  });
  renderGames('/all?spotlight=g_2', client);
  fireEvent.click(await screen.findByRole('button', { name: 'Goblin Cellar settings' }));
  const download = screen.getByRole('button', { name: 'Download' });
  fireEvent.click(download);
  fireEvent.click(screen.getByRole('button', { name: 'Miyoo Mini Flip' }));

  async function refresh(status: number) {
    detailsStatus = status;
    await act(async () => {
      await client.invalidateQueries({ queryKey: releaseKeys.published('g_2') });
      // React Query schedules its observer notification after the request resolves.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
  }

  await refresh(503);
  expect(screen.getByText('Checking the game')).toBeVisible();
  expect(exportSignal?.aborted).toBe(false);

  exportBuildId = 'build_01BX5ZZKBKACTAV9WEVGEMMVS0';
  await refresh(200);
  expect(screen.queryByRole('dialog', { name: 'Play on a handheld' })).not.toBeInTheDocument();
  expect(exportSignal?.aborted).toBe(true);
  expect(download).toHaveFocus();

  fireEvent.click(download);
  fireEvent.click(screen.getByRole('button', { name: 'Miyoo Mini Flip' }));
  expect(exportSignal?.aborted).toBe(false);

  await refresh(403);
  expect(screen.queryByRole('dialog', { name: 'Play on a handheld' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Goblin Cellar settings' })).not.toBeInTheDocument();
  expect(exportSignal?.aborted).toBe(true);
  expect(screen.getByRole('button', { name: 'Close game' })).toHaveFocus();

  await refresh(503);
  expect(screen.queryByRole('button', { name: 'Goblin Cellar settings' })).not.toBeInTheDocument();

  await refresh(200);
  expect(await screen.findByRole('button', { name: 'Goblin Cellar settings' })).toBeVisible();
  expect(screen.queryByRole('dialog', { name: 'Play on a handheld' })).not.toBeInTheDocument();
});

it('refreshes export eligibility when a player immediately reselects the game', async () => {
  session.capability = 'player';
  exportBuildId = 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ';
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  renderGames(['/all', '/all?spotlight=g_2'], client);
  expect(await screen.findByRole('button', { name: 'Goblin Cellar settings' })).toBeVisible();

  fireEvent.click(screen.getByTestId('history-back'));
  expect(screen.getByTestId('location')).toHaveTextContent(/^\/all$/u);
  exportBuildId = undefined;
  fireEvent.click(screen.getByTestId('history-forward'));

  expect(await screen.findByRole('button', { name: 'Play Goblin Cellar' })).toBeVisible();
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Goblin Cellar settings' })).toBeNull());
});

it('refreshes handheld export when a game is published with the spotlight open', async () => {
  queryClient.clear();
  gamesResponse = games.map((game) => ({ ...game, canManageAccess: game.id === 'g_2' }));
  const view = renderGames('/all?spotlight=g_2', queryClient);
  try {
    fireEvent.click(await screen.findByRole('button', { name: 'Goblin Cellar settings' }));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.queryByRole('button', { name: 'Download' })).not.toBeInTheDocument();

    exportBuildId = 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ';
    await act(() => refreshReleaseData('g_2'));

    expect(await screen.findByRole('button', { name: 'Download' })).toBeVisible();
    expect(screen.getByTestId('location')).toHaveTextContent('/all?spotlight=g_2');
  } finally {
    view.unmount();
    queryClient.clear();
  }
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('lists played games newest first, then never-played games by created time', async () => {
  gamesResponse = [
    {
      ...games[0]!,
      id: 'g_4',
      title: 'Newest unplayed',
      createdAt: '2026-11-05T00:00:00Z',
      updatedAt: '2026-11-20T00:00:00Z',
    },
    {
      ...games[0]!,
      id: 'g_5',
      title: 'Older unplayed',
      createdAt: '2026-11-02T00:00:00Z',
      updatedAt: '2026-11-19T00:00:00Z',
    },
    { ...games[2]!, lastPlayedAt: '2026-11-03T00:00:00Z' },
    { ...games[1]!, lastPlayedAt: '2026-11-04T00:00:00Z' },
  ];
  renderGames();
  await waitFor(() => {
    const ids = [...document.querySelectorAll('[data-game-id]')].map((node) => node.getAttribute('data-game-id'));
    // A newer game the player never opened must not jump above the games they just played (ticket 2267).
    expect(ids).toEqual(['g_2', 'g_3', 'g_4', 'g_5']);
  });
});

it('moves an older game to first when it is played most recently', async () => {
  gamesResponse = [
    { ...games[0]!, id: 'g_4', title: 'New game', createdAt: '2026-11-05T00:00:00Z', lastPlayedAt: null },
    { ...games[2]!, lastPlayedAt: '2026-11-19T00:00:00Z' },
    { ...games[1]!, lastPlayedAt: '2026-11-20T00:00:00Z' },
  ];
  renderGames();
  await waitFor(() => {
    const ids = [...document.querySelectorAll('[data-game-id]')].map((node) => node.getAttribute('data-game-id'));
    expect(ids.slice(0, 3)).toEqual(['g_2', 'g_3', 'g_4']);
  });
});

describe('GamesScreen', () => {
  it('does not show a share button for a selected game', async () => {
    const { container } = renderGames('/all?spotlight=g_2');
    await screen.findByRole('heading', { name: 'Goblin Cellar' });
    expect(container.querySelector('.game-copy')).toBeNull();
    expect(screen.queryByRole('button', { name: /Copy link/ })).toBeNull();
  });
  it('does not invent games when the catalogue is empty', async () => {
    gamesResponse = [];
    renderGames();

    await waitFor(() => expect(screen.queryByRole('button', { name: /^Mossy Leap:/ })).toBeNull());
    expect(screen.queryByRole('region', { name: /spotlight/ })).toBeNull();
  });

  it('shows player-appropriate empty library text', async () => {
    session.capability = 'player';
    gamesResponse = [];
    renderGames();
    expect(await screen.findByText('No games available yet.')).toBeInTheDocument();
  });

  it.each([
    { label: 'one game', count: 1 },
    { label: 'exactly one thumbnail row', count: 3 },
  ])('opens the first game when the library fits in $label', async ({ count }) => {
    gamesResponse = games.slice(0, count);
    setGridColumns(3);
    const { container } = renderGames('/all?test');

    // The selection and the spotlight mount either side of a paint; allow for a
    // slow first render under the fully parallel suite.
    await screen.findByRole('button', { name: /^Midnight Crumbs/ });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('spotlight=g_1'));
    expect(container.querySelectorAll('.game-tile')).toHaveLength(count);
    expect(container.querySelectorAll('[data-game-id].is-selected')).toHaveLength(1);
  });

  it('keeps the zoomed-out grid when the games overflow one thumbnail row', async () => {
    gamesResponse = [...games, { ...games[2]!, id: 'g_4', title: 'Fourth Game', updatedAt: '2026-10-24T00:00:00Z' }];
    setGridColumns(3);
    const { container } = renderGames('/all?test');

    await screen.findByRole('button', { name: 'Fourth Game' });
    expect(screen.queryByRole('region', { name: /spotlight/ })).toBeNull();
    expect(screen.getByTestId('location')).not.toHaveTextContent('spotlight');
    expect(container.querySelectorAll('.game-tile')).toHaveLength(4);
  });

  it('starts a selected trailer during the tile click and adopts that video', async () => {
    gamesResponse = games.map((game) => (game.id === 'g_1' ? { ...game, trailerUrl: '/trailer.mp4' } : game));
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockReturnValue(false);
    renderGames('/all?test');
    fireEvent.click(await screen.findByRole('button', { name: /^Midnight Crumbs:/ }));
    expect(play).toHaveBeenCalledOnce();
    const started = play.mock.instances[0];
    await waitFor(() => expect(document.querySelector('.game-trailer-layer video')).toBe(started), AUTO_SELECT);
  });

  it('stops a queued trailer when browser Back removes the selection', async () => {
    gamesResponse = games.map((game) => (game.id === 'g_1' ? { ...game, trailerUrl: '/trailer.mp4' } : game));
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    renderGames('/all?test');
    fireEvent.click(await screen.findByRole('button', { name: /^Midnight Crumbs:/ }));
    fireEvent.click(screen.getByText('Back'));
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('spotlight'));
    await waitFor(() => expect(pause).toHaveBeenCalled());
  });

  // Kevin: a game is always playable or editable at once; the game screen shows its loading screen until ready.
  it('opens a game via Enter even while its new build is running', async () => {
    jobsResponse = [{ ...jobs[0]!, gameId: 'g_2' }];
    renderGames('/all?test');
    const tile = await screen.findByRole('button', { name: /^Goblin Cellar:/ });
    fireEvent.click(tile);
    expect(await screen.findByRole('button', { name: 'Play Goblin Cellar' })).toBeEnabled();
    fireEvent.keyDown(screen.getByRole('grid', { name: 'Your games' }), { key: 'Enter' });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/g/g_2'));
  });

  it('does not open a restricted game with Enter', async () => {
    gamesResponse = [{ ...games[1]!, releaseState: 'coming_soon', canPlay: false, creationStatus: 'failed' }];
    renderGames('/all?test');
    fireEvent.click(await screen.findByRole('button', { name: 'Goblin Cellar: Coming soon' }, { timeout: 20_000 }));
    expect(await screen.findByRole('region', { name: 'Goblin Cellar spotlight' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Play Goblin Cellar' })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole('grid', { name: 'Your games' }), { key: 'Enter' });
    expect(screen.getByTestId('location')).not.toHaveTextContent('/g/g_2');
  });

  it('stops a gesture-started trailer if the screen unmounts before the detail mounts', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const { unmount } = renderGames('/all?test');
    startTrailer({ trailerUrl: '/trailer.mp4' });
    unmount();
    await waitFor(() => expect(pause).toHaveBeenCalled(), { timeout: 2000 });
  });

  it('expands the selected game inside its existing grid position and restores it on close', async () => {
    const { container } = renderGames('/all?test');
    const tile = await screen.findByRole('button', { name: /^Goblin Cellar:/ });
    const cell = tile.closest('[data-game-id]')!;
    const cover = cell.querySelector('.game-cover-host .game-cover-image');
    expect(cover).not.toBeNull();
    const id = cell.getAttribute('data-game-id');
    const order = [...container.querySelectorAll('[data-game-id]')].map((item) => item.getAttribute('data-game-id'));
    fireEvent.click(tile);
    const spotlight = await screen.findByRole('region', { name: /Goblin Cellar spotlight/ });
    expect(screen.queryByRole('button', { name: 'New game' })).not.toBeInTheDocument();
    expect(spotlight.closest('[data-game-id]')).toHaveAttribute('data-game-id', id);
    expect(spotlight.querySelector('.games-spotlight-media .game-cover-image')).toBe(cover);
    expect([...container.querySelectorAll('[data-game-id]')].map((item) => item.getAttribute('data-game-id'))).toEqual(
      order,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close game' }));
    expect(screen.getByRole('button', { name: 'New game' })).toBeVisible();
    expect(await screen.findByRole('button', { name: /^Goblin Cellar:/ })).toBeVisible();
    expect(container.querySelector('[data-game-id="g_2"] .game-cover-image')).toBe(cover);
  });

  it('keeps the grid dismissed after the closing navigation lands', async () => {
    renderGames('/games?test');
    fireEvent.click(await screen.findByRole('button', { name: /^Goblin Cellar:/ }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('spotlight=g_2'));

    fireEvent.keyDown(await screen.findByRole('button', { name: 'Close game' }), { key: 'Escape' });

    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('spotlight'));
    expect(screen.getByTestId('location-state')).toHaveTextContent('{"spotlightDismissed":true}');
    expect(screen.queryByRole('region', { name: /spotlight/ })).toBeNull();
  });

  it('keeps build status off tiles and the selected game', async () => {
    session.userId = 'u_1';
    let resolveJobs!: (response: Response) => void;
    const pendingJobs = new Promise<Response>((resolve) => {
      resolveJobs = resolve;
    });
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/games')) return json({ games });
      if (url.includes('/api/v1/jobs')) return pendingJobs;
      if (url.endsWith('/commands')) return json({ commands: commandsResponse });
      if (url.endsWith('/api/v1/games/g_2/branches')) return json({ branches });
      if (url.includes('/branches')) return json({ error: 'not_found' }, 404);
      return json({ error: 'unexpected' }, 500);
    });
    setGridColumns(2);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = renderGames('/all?test', client);

    await screen.findByRole('button', { name: /^Midnight Crumbs/ }, { timeout: 10000 });
    expect(screen.queryByRole('region', { name: /spotlight/ })).toBeNull();

    await act(async () => {
      resolveJobs(json({ jobs: [{ ...jobs[0]!, gameId: 'g_1' }] }));
      await pendingJobs;
    });

    await waitFor(() =>
      expect(client.getQueryData(['jobs', 'active', 'u_1', 'creator', 'none', session.sessionId])).toHaveLength(1),
    );
    expect(screen.queryByText('Building 40%')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).not.toHaveTextContent('spotlight');
    expect(container.querySelector<HTMLElement>('[data-game-id]')?.dataset.gameId).toBe('g_1');
    expect(container.querySelector('[data-game-id="g_1"] .game-new-badge')).toHaveTextContent('New');
    fireEvent.click(screen.getByRole('button', { name: /^Midnight Crumbs/ }));
    expect(await screen.findByRole('button', { name: 'Play Midnight Crumbs' })).toBeVisible();
    expect(screen.queryByText('Building 40%')).not.toBeInTheDocument();
  });

  it('renders real tiles and retains new badges during a build', async () => {
    session.userId = 'u_1';
    const { container } = renderGames();

    await screen.findByRole('button', { name: /^Midnight Crumbs/ });
    const tiles = [...container.querySelectorAll<HTMLElement>('[data-game-id]')];
    expect(tiles.slice(0, 3).map((tile) => tile.dataset.gameId)).toEqual(['g_1', 'g_3', 'g_2']);
    expect(screen.queryByText('Building 40%')).not.toBeInTheDocument();
    expect(screen.getAllByText('New').length).toBeGreaterThanOrEqual(2);
  }, 10_000);

  it('opens the URL-selected spotlight and falls back to main when branches are unavailable', async () => {
    gamesResponse = games.map((game) => ({ ...game, canEdit: true }));
    const { container } = renderGames('/all?spotlight=g_1');

    expect(await screen.findByRole('heading', { name: 'Midnight Crumbs' }, AUTO_SELECT)).toBeVisible();
    expect(container.querySelector('.games-spotlight-media .game-cover')).toBeVisible();
    expect(screen.queryByText(/Your library|My games|Selected game|Choose what happens next|Versions/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Close game' })).toContainHTML('<svg');
    expect(screen.queryByRole('listitem', { name: 'main' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Midnight Crumbs' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Play Midnight Crumbs' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/g/g_1?mode=play'));
  });

  it('carries the selected list location into an edit transition', async () => {
    renderGames('/all?spotlight=g_1');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Midnight Crumbs' }, AUTO_SELECT));
    expect(screen.getByTestId('location')).toHaveTextContent('/g/g_1?mode=edit');
    const state = JSON.parse(screen.getByTestId('location-state').textContent!);
    expect(state.editOrigin).toMatchObject({
      pathname: '/all',
      search: '?spotlight=g_1',
      transition: expect.any(String),
    });
    expect(JSON.stringify(state)).not.toContain('Midnight Crumbs');
  });

  it('keeps the real list while the real editor checks access without title music', async () => {
    const originalFetch = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((input, init) =>
      String(input).endsWith('/api/v1/games/g_1') ? new Promise(() => {}) : originalFetch(input, init),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createMemoryRouter(
      [
        {
          path: '/all',
          element: (
            <GameMenuProvider>
              <GamesScreen />
            </GameMenuProvider>
          ),
        },
        { path: '/g/:gameId', element: <GameMenuProvider>{gameRoute.element}</GameMenuProvider> },
        { path: '/', element: <h1>Title screen</h1> },
      ],
      { initialEntries: ['/all?spotlight=g_1'] },
    );
    const { container } = render(
      <QueryClientProvider client={client}>
        <App router={router} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Midnight Crumbs' }, AUTO_SELECT));
    await waitFor(() => expect(router.state.location.pathname).toBe('/g/g_1'));
    expect(await screen.findByRole('button', { name: 'Edit Midnight Crumbs' })).toHaveAttribute('aria-busy', 'true');
    expect(container.querySelector('.game-screen')).not.toBeNull();
    expect(screen.queryByText('Title screen')).toBeNull();
    expect(music.set.mock.calls.some(([name]) => name === 'title' || name === 'loading')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Close game' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/all'));
    expect(await screen.findByRole('button', { name: 'Edit Midnight Crumbs' })).toBeEnabled();
  }, 20_000);

  it('returns to the list without title music when edit access was revoked', async () => {
    const originalFetch = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((input, init) =>
      String(input).endsWith('/api/v1/games/g_1')
        ? Promise.resolve(json({ ...games[0], canEdit: false }))
        : originalFetch(input, init),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createMemoryRouter(
      [
        {
          path: '/all',
          element: (
            <GameMenuProvider>
              <GamesScreen />
            </GameMenuProvider>
          ),
        },
        { path: '/g/:gameId', element: <GameMenuProvider>{gameRoute.element}</GameMenuProvider> },
        { path: '/', element: <h1>Title screen</h1> },
      ],
      { initialEntries: ['/all?spotlight=g_1'] },
    );
    render(
      <QueryClientProvider client={client}>
        <App router={router} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Midnight Crumbs' }, AUTO_SELECT));
    await waitFor(() =>
      expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith('/api/v1/games/g_1'))).toBe(true),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe('/all'));
    expect(screen.queryByText('Title screen')).toBeNull();
    expect(music.set.mock.calls.some(([name]) => name === 'title' || name === 'loading')).toBe(false);
  }, 20_000);

  it('holds the selected game from the snapshot during edit re-attestation', async () => {
    session.attested = false;
    const { container } = renderGames('/all?spotlight=g_1', undefined, {
      editLoading: true,
      editSnapshot: { games, jobs },
    });
    expect(await screen.findByRole('heading', { name: 'Midnight Crumbs' })).toBeVisible();
    expect(container.querySelector<HTMLElement>('[data-game-id]')?.dataset.gameId).toBe('g_1');
    expect(screen.getByRole('button', { name: 'Edit Midnight Crumbs' })).toBeDisabled();
  });

  it('hides an editor-transition snapshot after account authorization is denied', () => {
    session.attested = false;
    session.meError = true;
    session.meErrorValue = new ApiError(403, {});
    renderGames('/all?spotlight=g_1', undefined, { editLoading: true, editSnapshot: { games, jobs } });
    expect(screen.queryByRole('heading', { name: 'Midnight Crumbs' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New game' })).toBeNull();
  });

  it('hides the editor snapshot after a confirmed downgrade to player', () => {
    session.capability = 'player';
    renderGames('/all?spotlight=g_1', undefined, { editLoading: true, editSnapshot: { games, jobs } });
    expect(screen.queryByRole('heading', { name: 'Midnight Crumbs' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New game' })).toBeNull();
  });

  it('hides the editor snapshot as soon as a downgrade is reported', async () => {
    const props = { editLoading: true, editSnapshot: { games, jobs } };
    const { unmount } = renderGames('/all?spotlight=g_1', undefined, props);
    expect(await screen.findByRole('heading', { name: 'Midnight Crumbs' })).toBeInTheDocument();
    session.attested = false;
    act(() =>
      window.dispatchEvent(new CustomEvent('ogm:access-state', { detail: { userId: 'u_1', capability: 'player' } })),
    );
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Midnight Crumbs' })).toBeNull());
    unmount();
    renderGames('/all?spotlight=g_1', undefined, props);
    expect(screen.queryByRole('heading', { name: 'Midnight Crumbs' })).toBeNull();
  }, 30_000);

  it('locks owner actions while the editor loads so none can abandon the held list', async () => {
    const owned = { ...games[0], canManageAccess: true, canManageRelease: true, releaseState: 'coming_soon' as const };
    renderGames('/all?spotlight=g_1', undefined, {
      editLoading: true,
      editSnapshot: { games: [owned, ...games.slice(1)], jobs },
    });
    expect(await screen.findByRole('heading', { name: 'Midnight Crumbs' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Midnight Crumbs settings' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Play Midnight Crumbs' })).toBeDisabled();
  });

  it('offers a player-only account no editing or game creation', async () => {
    session.capability = 'player';
    renderGames('/all?spotlight=g_1');

    expect(await screen.findByRole('heading', { name: 'Midnight Crumbs' }, AUTO_SELECT)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Play Midnight Crumbs' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Edit Midnight Crumbs' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close game' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Midnight Crumbs' })).toBeNull());
    expect(screen.queryByRole('button', { name: 'New game' })).toBeNull();
  });

  it('offers no editing on a game another creator owns', async () => {
    session.userId = 'u_2';
    gamesResponse = games.map((game) => ({ ...game, canEdit: false }));
    renderGames('/all?spotlight=g_1');

    expect(await screen.findByRole('heading', { name: 'Midnight Crumbs' }, AUTO_SELECT)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Edit Midnight Crumbs' })).toBeNull();
  });

  it('uses the prototype creation affordance without adding helper copy', async () => {
    const { container } = renderGames();

    await screen.findByRole('button', { name: 'New game' });
    expect(screen.getByRole('button', { name: 'New game' }).textContent).toBe('');
    expect(screen.getByRole('button', { name: 'New game' })).toHaveClass(
      'ogm-glass-orb',
      'ogm-tone-create',
      'ogm-size-fab',
    );
    const plus = container.querySelector('.games-new .plus');
    expect(plus).not.toHaveTextContent('+');
    expect(plus?.querySelector('svg')).toHaveAttribute('viewBox', '0 0 16 16');
    expect(plus?.querySelector('path')).toHaveAttribute('d', 'M8 2.5v11M2.5 8h11');
    expect(screen.queryByText(/Create a new game|Add another game|Start creating/)).toBeNull();
  });

  it('commits keyboard selection before a subsequent Escape', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createMemoryRouter(
      [
        {
          path: '/all',
          element: (
            <GameMenuProvider>
              <GamesScreen />
            </GameMenuProvider>
          ),
        },
      ],
      { initialEntries: ['/all?test'] },
    );
    render(
      <QueryClientProvider client={client}>
        <App router={router} />
      </QueryClientProvider>,
    );
    const tile = await screen.findByRole('button', { name: /^Midnight Crumbs/ });
    act(() => {
      tile.focus();
      tile.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(screen.getByRole('button', { name: 'Close game' })).toHaveFocus();
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await waitFor(() => expect(router.state.location.search).not.toContain('spotlight'));
    expect(router.state.location.search).toContain('test');
    expect(router.state.location.state).toEqual({ spotlightDismissed: true });
  });

  it('writes selection to the URL and returns focus to the tile after closing with Escape', async () => {
    renderGames('/all?test');
    const tile = await screen.findByRole('button', { name: /^Goblin Cellar/ });

    fireEvent.click(tile);
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('spotlight=g_2'));
    expect(await screen.findByRole('button', { name: 'Play Goblin Cellar' })).toBeEnabled();

    const close = screen.getByRole('button', { name: 'Close game' });
    await waitFor(() => expect(close).toHaveFocus());
    fireEvent.keyDown(close, { key: 'Escape' });
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('spotlight'));
    await waitFor(() => expect(screen.getByRole('button', { name: /^Goblin Cellar/ })).toHaveFocus());
  });

  it('focuses the close control when reopening during the exit animation', async () => {
    renderGames('/all?test');
    const tile = await screen.findByRole('button', { name: /^Goblin Cellar/ });
    fireEvent.click(tile);
    const close = await screen.findByRole('button', { name: 'Close game' });
    fireEvent.keyDown(close, { key: 'Escape' });
    expect(close.closest('.game-cell-exiting')).not.toBeNull();
    fireEvent.click(tile);
    expect(screen.getByRole('button', { name: 'Close game' })).toBe(close);
    expect(close).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('spotlight'));
  });

  it('does not auto-select again when a user chooses and closes a game before measurement settles', async () => {
    let template = 'none';
    vi.stubGlobal('ResizeObserver', undefined);
    const original = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudoElement) => {
      const styles = original(element, pseudoElement);
      if (!element.classList.contains('games-grid')) return styles;
      return new Proxy(styles, {
        get(target, property, receiver) {
          if (property === 'gridTemplateColumns') return template;
          return Reflect.get(target, property, receiver);
        },
      });
    });
    renderGames('/all?test');
    const tile = await screen.findByRole('button', { name: /^Goblin Cellar/ });

    fireEvent.click(tile);
    const close = await screen.findByRole('button', { name: 'Close game' });
    fireEvent.keyDown(close, { key: 'Escape' });
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('spotlight'));

    template = '320px 320px 320px';
    fireEvent(window, new Event('resize'));

    expect(screen.getByTestId('location')).not.toHaveTextContent('spotlight');
    expect(screen.queryByRole('region', { name: /spotlight/ })).toBeNull();
  });

  it('shows the saved library immediately while refreshing it', async () => {
    session.userId = 'user-1';
    localStorage.setItem('ogm.games.v2.user-1', JSON.stringify(games));
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/api/v1/games')) return new Promise<Response>(() => {});
      return json({ jobs });
    });
    setGridColumns(20);
    renderGames();
    expect(screen.getAllByRole('button', { name: /Midnight Crumbs/ }).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.queryByText('Building 40%')).not.toBeInTheDocument());
    expect(screen.queryByRole('progressbar', { name: 'Loading' })).toBeNull();
    expect(screen.getByTestId('location')).not.toHaveTextContent('spotlight');
  });

  it('does not show a cached creator library while a Player catalogue is loading', () => {
    session.capability = 'player';
    session.userId = 'user-1';
    localStorage.setItem('ogm.games.v2.user-1', JSON.stringify(games));
    vi.mocked(fetch).mockImplementation(async () => new Promise<Response>(() => {}));
    renderGames();
    expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Midnight Crumbs/ })).toBeNull();
  });

  it('hides a stale Player catalogue while it is being refreshed', () => {
    session.capability = 'player';
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['games', 'u_1', 'player'], games);
    vi.mocked(fetch).mockImplementation(async () => new Promise<Response>(() => {}));
    renderGames('/all', client);
    expect(screen.queryByRole('button', { name: /Midnight Crumbs/ })).toBeNull();
  });

  it('keeps the selected Player game visible when an already displayed catalogue refreshes', async () => {
    session.capability = 'player';
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderGames('/all?spotlight=g_1', client);
    expect(await screen.findByRole('region', { name: /Midnight Crumbs/i })).toBeInTheDocument();
    const originalFetch = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((input, init) =>
      String(input).endsWith('/api/v1/games') ? new Promise<Response>(() => {}) : originalFetch(input, init),
    );
    act(() => {
      void client.invalidateQueries({ queryKey: ['games', 'u_1', 'player'] });
    });
    await waitFor(() => expect(client.getQueryState(['games', 'u_1', 'player'])?.fetchStatus).toBe('fetching'));
    expect(screen.getByRole('region', { name: /Midnight Crumbs/i })).toBeInTheDocument();
  }, 30_000);

  it('keeps the selected player game during same-session account revalidation', async () => {
    session.capability = 'player';
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderGames('/all?spotlight=g_1', client);
    expect(await screen.findByRole('region', { name: /Midnight Crumbs/i })).toBeInTheDocument();
    const originalFetch = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((input, init) =>
      String(input).endsWith('/api/v1/games') ? new Promise<Response>(() => {}) : originalFetch(input, init),
    );
    session.attested = false;
    session.meFetching = true;
    session.meDataMissing = true;
    act(() => {
      void client.invalidateQueries({ queryKey: ['games', 'u_1', 'player'] });
      client.setQueryData(
        ['games', 'u_1', 'player'],
        games.map((game) => ({ ...game, tagline: 'refreshing' })),
      );
    });
    await waitFor(() => expect(client.getQueryState(['games', 'u_1', 'player'])?.fetchStatus).toBe('fetching'));
    await waitFor(() => expect(screen.getByRole('region', { name: /Midnight Crumbs/i })).toBeInTheDocument());
    session.meDataMissing = false;
    session.meUserId = 'u_2';
    act(() =>
      client.setQueryData(
        ['games', 'u_1', 'player'],
        games.map((game) => ({ ...game, tagline: 'other account' })),
      ),
    );
    await waitFor(() => expect(screen.queryByRole('region', { name: /Midnight Crumbs/i })).toBeNull());
  }, 30_000);

  it('keeps the selected player game while real account and games queries revalidate', async () => {
    session.capability = 'player';
    session.realAccount = true;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const originalFetch = vi.mocked(fetch).getMockImplementation()!;
    let hold = false;
    let finishAccount!: (response: Response) => void;
    vi.mocked(fetch).mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith('/api/v1/me'))
        return hold
          ? new Promise<Response>((resolve) => {
              finishAccount = resolve;
            })
          : Promise.resolve(json({ user: { id: 'u_1' }, capability: 'player', platformRole: 'none' }));
      if (url.endsWith('/api/v1/games') && hold) return new Promise<Response>(() => {});
      return originalFetch(input, init);
    });
    renderGames('/all?spotlight=g_1', client);
    expect(await screen.findByRole('region', { name: /Midnight Crumbs/i })).toBeInTheDocument();
    hold = true;
    act(() => {
      void client.resetQueries({ queryKey: ['admin', 'me', 'u_1', 'session-1'], exact: true });
      void client.invalidateQueries({ queryKey: ['games', 'u_1', 'player'] });
    });
    await waitFor(() => expect(finishAccount).toBeDefined());
    expect(client.getQueryState(['games', 'u_1', 'player'])?.fetchStatus).toBe('fetching');
    expect(screen.getByRole('region', { name: /Midnight Crumbs/i })).toBeInTheDocument();
    await act(async () => finishAccount(json({ error: 'forbidden' }, 403)));
    await waitFor(() => expect(screen.queryByRole('region', { name: /Midnight Crumbs/i })).toBeNull());
  }, 30_000);

  it('retains the displayed Player catalogue after a network error, but hides it after access is denied', async () => {
    session.capability = 'player';
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderGames('/all?spotlight=g_1', client);
    expect(await screen.findByRole('region', { name: /Midnight Crumbs/i })).toBeInTheDocument();
    const originalFetch = vi.mocked(fetch).getMockImplementation()!;
    let status = 503;
    vi.mocked(fetch).mockImplementation((input, init) =>
      String(input).endsWith('/api/v1/games')
        ? Promise.resolve(json({ error: 'unavailable' }, status))
        : originalFetch(input, init),
    );
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['games', 'u_1', 'player'] });
    });
    expect(screen.getByRole('region', { name: /Midnight Crumbs/i })).toBeInTheDocument();
    status = 403;
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['games', 'u_1', 'player'] });
    });
    await waitFor(() => expect(screen.queryByRole('region', { name: /Midnight Crumbs/i })).toBeNull());
    status = 503;
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['games', 'u_1', 'player'] });
    });
    expect(screen.queryByRole('region', { name: /Midnight Crumbs/i })).toBeNull();
  }, 30_000);

  it('keeps a previously attested list on a transient account error but clears it on denial or session change', async () => {
    session.capability = 'player';
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderGames('/all?spotlight=g_1', client);
    expect(await screen.findByRole('region', { name: /Midnight Crumbs/i })).toBeInTheDocument();
    session.attested = false;
    session.meError = true;
    session.meErrorValue = new Error('offline');
    act(() => client.setQueryData(['games', 'u_1', 'player'], [...games]));
    expect(screen.getByRole('region', { name: /Midnight Crumbs/i })).toBeInTheDocument();
    session.meErrorValue = new ApiError(403, {});
    act(() => client.setQueryData(['games', 'u_1', 'player'], [...games]));
    await waitFor(() => expect(screen.queryByRole('region', { name: /Midnight Crumbs/i })).toBeNull());
    session.meErrorValue = new Error('offline');
    session.sessionId = 'session-2';
    act(() => client.setQueryData(['games', 'u_1', 'player'], [...games]));
    expect(screen.queryByRole('region', { name: /Midnight Crumbs/i })).toBeNull();
  }, 30_000);

  it('hides management controls and closes settings when account attestation is lost', async () => {
    gamesResponse = games.map((game) => ({ ...game, canManageAccess: true, canManageRelease: true }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderGames('/all?spotlight=g_1', client);
    fireEvent.click(await screen.findByRole('button', { name: 'Midnight Crumbs settings' }));
    expect(screen.getByRole('button', { name: /^Access/ })).toBeInTheDocument();
    session.attested = false;
    session.meError = true;
    session.meErrorValue = new Error('offline');
    act(() =>
      client.setQueryData(
        ['games', 'u_1', 'creator'],
        gamesResponse.map((game) => ({ ...game, tagline: 'updated' })),
      ),
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Access/ })).toBeNull());
    expect(screen.queryByRole('button', { name: 'Midnight Crumbs settings' })).toBeNull();
  }, 30_000);

  it('closes the cog tools after a confirmed downgrade to player', async () => {
    gamesResponse = games.map((game) => ({ ...game, canManageAccess: true, canManageRelease: true }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderGames('/all?spotlight=g_1', client);
    fireEvent.click(await screen.findByRole('button', { name: 'Midnight Crumbs settings' }));
    expect(screen.getByRole('button', { name: /^Access/ })).toBeInTheDocument();
    session.capability = 'player';
    act(() =>
      client.setQueryData(
        ['games', 'u_1', 'creator'],
        gamesResponse.map((game) => ({ ...game, tagline: 'changed' })),
      ),
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Access/ })).toBeNull());
    expect(screen.queryByRole('button', { name: 'Midnight Crumbs settings' })).toBeNull();
  }, 30_000);

  it('does not restore a denied creator library after a later network error', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = renderGames('/all?spotlight=g_1', client);
    expect(await screen.findByRole('region', { name: /Midnight Crumbs/i })).toBeInTheDocument();
    const originalFetch = vi.mocked(fetch).getMockImplementation()!;
    let status = 403;
    vi.mocked(fetch).mockImplementation((input, init) =>
      String(input).endsWith('/api/v1/games')
        ? Promise.resolve(json({ error: 'unavailable' }, status))
        : originalFetch(input, init),
    );
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['games', 'u_1', 'creator'] });
    });
    await waitFor(() => expect(screen.queryByRole('region', { name: /Midnight Crumbs/i })).toBeNull());
    status = 503;
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['games', 'u_1', 'creator'] });
    });
    expect(screen.queryByRole('region', { name: /Midnight Crumbs/i })).toBeNull();
    expect(localStorage.getItem('ogm.games.v2.u_1')).toBeNull();
    unmount();
    renderGames('/all?spotlight=g_1', client);
    await waitFor(() => expect(client.getQueryState(['games', 'u_1', 'creator'])?.fetchStatus).toBe('idle'));
    expect(screen.queryByRole('region', { name: /Midnight Crumbs/i })).toBeNull();
  }, 30_000);

  it('revalidates a fresh creator query before lifting a prior denial', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
    client.setQueryData(['games', 'u_1', 'creator'], games);
    denyGames('u_1');
    renderGames('/all?spotlight=g_1', client);
    await waitFor(() =>
      expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith('/api/v1/games'))).toBe(true),
    );
    expect(await screen.findByRole('region', { name: /Midnight Crumbs/i })).toBeInTheDocument();
  }, 30_000);

  it('shows a wordless loading bar while the first library request is pending', () => {
    vi.mocked(fetch).mockImplementation(async () => new Promise<Response>(() => {}));
    renderGames();
    expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeInTheDocument();
    expect(screen.queryByText('Loading your games…')).toBeNull();
  });

  it('offers retry if the account check fails before the library can load', () => {
    session.attested = false;
    session.meError = true;
    renderGames();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(session.refetch).toHaveBeenCalledOnce();
    expect(screen.queryByRole('progressbar', { name: 'Loading' })).toBeNull();
  });

  it('keeps cached tiles visible and offers retry when a refresh fails', async () => {
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/games')) return json({ error: 'unavailable' }, 503);
      if (url.includes('/api/v1/jobs')) return json({ jobs: [] });
      return json({ error: 'not_found' }, 404);
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['games', 'u_1', 'creator'], games);

    const { container } = renderGames('/all', client);

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t refresh the library');
    expect(container.querySelectorAll('[data-game-id]')).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' })).toHaveClass('ogm-glass-button');
  });

  it('loads the library without an error banner when only the jobs poll fails', async () => {
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/games')) return json({ games });
      if (url.includes('/api/v1/jobs')) return json({ error: 'unavailable' }, 503);
      return json({ error: 'not_found' }, 404);
    });

    const { container } = renderGames();

    await screen.findByRole('button', { name: /^Midnight Crumbs/ });
    expect(container.querySelectorAll('[data-game-id]')).toHaveLength(3);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  // The game-level Commands inbox (M3) sits in the spotlight for the selected game, not on every tile.
  it('lists the selected game’s open Commands in its spotlight and answers them', async () => {
    commandsResponse = [commandFixture({ job_id: 'j_1', title: 'Moon gate' })];
    setGridColumns(3);
    renderGames('/games?test&spotlight=g_1');

    const option = await screen.findByRole('button', { name: 'Stone arch' }, { timeout: 3000 });
    expect(screen.getByText('Which gate should the courtyard use?')).toBeVisible();
    expect(screen.getByRole('region', { name: /Midnight Crumbs spotlight/ })).toContainElement(option);

    fireEvent.click(option);

    await waitFor(() =>
      expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input).endsWith('/commands/m_3/answer'))).toBe(true),
    );
  });
});
