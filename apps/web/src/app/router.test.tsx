vi.mock('../routes/games/useGames', () => ({ useGames: () => ({ data: [] }) }));
vi.mock('../routes/signin/SignInScreen', () => ({ SignInScreen: () => <h1>Sign in</h1> }));

import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, matchRoutes, RouterProvider, useLocation } from 'react-router';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

import { RESERVED_GAME_SLUGS } from '@ogm/contracts/browser';

import { authClient } from '../lib/api/auth';
import { useGameMenu } from './GameMenu';
import { collectScreenRoutes, screenRouteObjects } from './router';
import type { ScreenRoute } from './screen';

const captureError = vi.hoisted(() => vi.fn());
const renderToasts = vi.hoisted(() => vi.fn<(props: { playActions: boolean }) => null>(() => null));
const capability = vi.hoisted(() => ({
  current: 'creator' as 'creator' | 'player',
  needsName: false,
  error: false,
  noData: false,
  refetch: vi.fn(),
}));
const session = vi.hoisted(() => ({ signedIn: false }));
vi.mock('../lib/api/capability', () => ({
  useCapability: () => ({
    data: capability.noData ? undefined : { capability: capability.current, nameSetupRequired: capability.needsName },
    isPending: false,
    isFetching: false,
    isError: capability.error,
    refetch: capability.refetch,
  }),
  useCreatorCapability: () => capability.current === 'creator',
}));
const soundApi = vi.hoisted(() => ({
  getVolume: vi.fn(() => 1),
  onChange: vi.fn(() => () => undefined),
  setMuted: vi.fn(),
  setVolume: vi.fn(),
  status: vi.fn(() => 'off' as const),
  unlock: vi.fn(),
}));

vi.mock('../features/bug-report', () => ({
  BugButton: () => null,
  BugSheet: () => null,
  useBugDraft: () => ({}),
  captureError,
}));
vi.mock('../features/build-chat/BuildChatDock', () => ({
  BuildChatDock: () => <button type="button">Build chat</button>,
}));
vi.mock('../features/build-chat/jobs', () => ({
  isTerminal: (value: string) => ['done', 'failed', 'cancelled'].includes(value),
  useMyJobs: () => ({ jobs: [], active: [], games: [] }),
}));

vi.mock('../features/worker-builds/useWorkers', () => ({ useWorkers: () => ({ workers: [], feeds: [] }) }));
vi.mock('../features/worker-builds/useAdminReviewGames', () => ({
  useAdminReviewGames: () => ({ data: undefined, isError: false, isLoading: false }),
}));
vi.mock('../features/worker-builds/useWorkerReviews', () => ({
  useWorkerReviews: () => ({ reviews: [], error: false, loading: false }),
}));
vi.mock('../features/worker-builds/usePastTickets', () => ({
  usePastTickets: () => ({ tickets: [], error: false, loading: false }),
}));
vi.mock('../features/game-menu/useTasks', () => ({
  useTasks: () => ({ tasks: [], error: false, loading: false, denied: false }),
}));
vi.mock('../features/commands-inbox/commands', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../features/commands-inbox/commands')>()),
  useCreatorCommands: () => ({ commands: [], sessions: [] }),
  useCreatorReviewCommands: () => ({ commands: [], error: false }),
  useCoreReviewCommands: () => ({ commands: [], targets: [], error: false, loading: false }),
}));

vi.mock('../features/executor-thread/thread', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../features/executor-thread/thread')>()),
  useThreadAccess: () => false,
}));

vi.mock('../routes/admin/api', () => ({ useAdminMe: () => ({ data: undefined }) }));

vi.mock('../lib/notify', () => ({ Toasts: renderToasts, useNotificationFeed: () => undefined }));

vi.mock('../lib/sound', () => soundApi);

vi.mock('../lib/api/session', () => ({
  useSession: () => ({ data: session.signedIn ? { user: { id: 'u1' } } : null, isPending: false }),
}));
vi.mock('../features/account/NameForm', () => ({ NameForm: () => <p>Required name form</p> }));

const routeTable = [
  '/',
  '/signin',
  '/connect/github',
  '/all',
  '/games',
  '/play/castle-game',
  '/new',
  '/g/game-1',
  '/g/game-1/versions',
  '/g/game-1/releases',
  '/g/game-1/merge',
  '/g/game-1/merge/plan-1',
  '/join/invite-1',
  '/admin',
  '/admin/invites',
  '/admin/budgets',
  '/admin/builds',
  '/admin/builds/job-1',
  '/admin/intake',
  '/admin/import',
  '/admin/mail',
  '/admin/mail/mail-1',
  '/settings',
  '/blobs',
  '/blobs/play',
  '/blobs/review/12',
];

describe('screen route collection', () => {
  afterEach(() => {
    capability.current = 'creator';
    capability.needsName = false;
    capability.error = false;
    capability.noData = false;
    capability.refetch.mockReset();
    session.signedIn = false;
    cleanup();
    captureError.mockReset();
    soundApi.setMuted.mockReset();
    soundApi.setVolume.mockReset();
    soundApi.unlock.mockReset();
    vi.restoreAllMocks();
  });

  it('asks new accounts for a name before showing protected screens', () => {
    session.signedIn = true;
    capability.needsName = true;
    const routes = collectScreenRoutes({
      '../routes/games/route.tsx': {
        route: { path: '/all', element: <h1>Games</h1>, chrome: 'bare', auth: 'required' },
      },
    });
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/all'] })} />);
    expect(screen.getByText('Required name form')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Games' })).toBeNull();
  });

  it('asks a newly signed-in account for a name on the title screen', () => {
    session.signedIn = true;
    capability.needsName = true;
    const routes = collectScreenRoutes({
      '../routes/title/route.tsx': { route: { path: '/', element: <h1>Title</h1>, chrome: 'bare', auth: 'none' } },
    });
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/'] })} />);
    expect(screen.getByText('Required name form')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Title' })).toBeNull();
  });

  it('asks a newly signed-in account for a name before a shared play link', () => {
    session.signedIn = true;
    capability.needsName = true;
    const routes = collectScreenRoutes({
      '../routes/play/route.tsx': {
        route: { path: '/play/:ref', element: <h1>Shared game</h1>, chrome: 'bare', auth: 'none' },
      },
    });
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/play/missing'] })} />);
    expect(screen.getByText('Required name form')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Shared game' })).toBeNull();
  });

  it('keeps an established screen mounted on a background account error', () => {
    session.signedIn = true;
    capability.error = true;
    const routes = collectScreenRoutes({
      '../routes/games/route.tsx': {
        route: { path: '/all', element: <h1>Games</h1>, chrome: 'bare', auth: 'required' },
      },
    });
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/all'] })} />);
    expect(screen.getByRole('heading', { name: 'Games' })).toBeVisible();
  });

  it('offers retry when the first account request fails', () => {
    session.signedIn = true;
    capability.error = true;
    capability.noData = true;
    const routes = collectScreenRoutes({
      '../routes/games/route.tsx': {
        route: { path: '/all', element: <h1>Games</h1>, chrome: 'bare', auth: 'required' },
      },
    });
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/all'] })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(capability.refetch).toHaveBeenCalledOnce();
  });

  it.each(['/new/', '/NEW', '/n%65w'])('redirects a Player from %s on client navigation', async (path) => {
    capability.current = 'player';
    const routes = collectScreenRoutes({
      '../routes/new/route.tsx': { route: { path: '/new', element: <h1>New game</h1>, chrome: 'app', auth: 'none' } },
      '../routes/games/route.tsx': { route: { path: '/all', element: <h1>Games</h1>, chrome: 'app', auth: 'none' } },
    });
    const router = createMemoryRouter(routes, { initialEntries: [path] });
    render(<RouterProvider router={router} />);
    expect(await screen.findByRole('heading', { name: 'Games' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'New game' })).toBeNull();
  });

  // A mounted better-auth session store unmounts on a 1 s timer that touches `window`; if it outlives the file, it
  // fires after jsdom is gone and fails the run with an unhandled error (#615).
  afterAll(() => {
    expect((authClient.$store.atoms.session as unknown as { active?: boolean }).active).toBeFalsy();
  });

  it.each(routeTable)('resolves %s through a screen module', (path) => {
    expect(matchRoutes(screenRouteObjects, path)![0]!.route.path).not.toBe('/*');
  });

  it('redirects retired showcase bookmarks through sign-in and preserves game subroutes', async () => {
    for (const [path, expected] of [
      ['assets', 'assets'],
      ['merge', 'merge/:planId?'],
      ['play', '/g/:gameId/play'],
      ['releases', 'releases'],
      ['review-play-test', '/g/:gameId/review-play-test'],
      ['versions', 'versions'],
    ]) {
      expect(matchRoutes(screenRouteObjects, `/g/showcase/${path}`)?.at(-1)?.route.path).toBe(expected);
    }
    const router = createMemoryRouter(screenRouteObjects, {
      initialEntries: ['/G/%73howcase/blobs//?mode=edit'],
    });
    render(<RouterProvider router={router} />);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/signin');
      expect(router.state.location.search).toBe('?next=%2Fall');
      expect(router.state.historyAction).toBe('REPLACE');
    });
  });

  // A game's short link sits at the top of the path (#591). Every screen's first segment must be a slug the API never
  // hands out, or a game made before the screen existed would hold the screen's address.
  it('reserves every screen’s first path segment as a game slug', () => {
    const segments = screenRouteObjects
      .map((route) => route.path!.split('/')[1]!)
      .filter((segment) => !['', '*'].includes(segment) && !segment.startsWith(':'));
    expect(segments.length).toBeGreaterThan(5);
    expect(segments.filter((segment) => !RESERVED_GAME_SLUGS.has(segment))).toEqual([]);
  });

  it.each(['/new', '/settings', '/admin', '/all', '/login'])('keeps %s on its screen, not a game link', (path) => {
    const matched = matchRoutes(screenRouteObjects, path)!;
    expect(matched[0]!.route.path).toBe(path);
  });

  it('collects a fixture screen from the glob result without router edits', () => {
    const fixture: ScreenRoute = {
      path: '/fixture',
      element: <h1>Fixture</h1>,
      chrome: 'bare',
      auth: 'none',
    };

    const routes = collectScreenRoutes({
      '../routes/__fixture__/route.tsx': { route: fixture },
    });

    expect(matchRoutes(routes, '/fixture')).not.toBeNull();
  });

  it('provides game menu state to bare routes', async () => {
    const routes = collectScreenRoutes({
      '../routes/__fixture__/route.tsx': {
        route: {
          path: '/fixture',
          element: <BareMenuConsumer />,
          chrome: 'bare',
          auth: 'none',
        },
      },
    });
    const router = createMemoryRouter(routes, { initialEntries: ['/fixture'] });

    render(<RouterProvider router={router} />);
    const toggle = await screen.findByRole('button', { name: 'Open fixture menu' });
    fireEvent.click(toggle);

    expect(toggle).toHaveTextContent('Close fixture menu');
  });

  it('names a module that omits its route export', () => {
    expect(() => collectScreenRoutes({ '../routes/broken/route.tsx': {} })).toThrow('../routes/broken/route.tsx');
  });

  it('keeps the chat dock mounted when a screen render crashes', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const routes = collectScreenRoutes({
      '../routes/games/route.tsx': {
        route: {
          path: '/games',
          element: <BrokenPicker />,
          chrome: 'app',
          auth: 'none',
        },
      },
      '../routes/new/route.tsx': {
        route: {
          path: '/new',
          element: <h1>New game</h1>,
          chrome: 'app',
          auth: 'none',
        },
      },
      '../routes/game/route.tsx': {
        route: {
          path: '/g/:gameId',
          element: <BrokenPicker />,
          chrome: 'app',
          auth: 'none',
        },
      },
    });
    const router = createMemoryRouter(routes, { initialEntries: ['/games?spotlight=g_1'] });

    render(<RouterProvider router={router} />);

    expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible();
    expect(document.querySelector('#chat-dock-slot')).toContainElement(
      screen.getByRole('button', { name: 'Build chat' }),
    );
    await waitFor(() =>
      expect(captureError).toHaveBeenCalledWith(expect.any(Error), { route: '/games', gameId: 'g_1' }),
    );

    await router.navigate('/new');
    expect(await screen.findByRole('heading', { name: 'New game' })).toBeVisible();

    captureError.mockClear();
    await router.navigate('/g/g_2');
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible();
    await waitFor(() =>
      expect(captureError).toHaveBeenCalledWith(expect.any(Error), { route: '/g/g_2', gameId: 'g_2' }),
    );
  }, 10_000);

  it('wraps app routes in the prototype studio chrome', async () => {
    const routes = collectScreenRoutes({
      '../routes/games/route.tsx': {
        route: {
          path: '/games',
          element: <h1>Games</h1>,
          chrome: 'app',
          auth: 'none',
        },
      },
    });
    const router = createMemoryRouter(routes, { initialEntries: ['/games'] });

    render(<RouterProvider router={router} />);

    expect(await screen.findByRole('link', { name: 'Open Game Maker' })).toHaveAttribute('href', '/');
    expect(document.querySelector('.studio-backdrop')).toBeInTheDocument();
    expect(document.querySelector('.studio-backdrop canvas')).not.toBeInTheDocument();
    const menu = screen.getByRole('button', { name: 'Menu' });
    expect(menu).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(menu);

    expect(menu).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('dialog', { name: 'Menu' })).toBeVisible();
  });

  it('marks only the game root in play mode as full-screen chrome', async () => {
    const routes = collectScreenRoutes({
      '../routes/game/route.tsx': {
        route: {
          path: '/g/:gameId',
          element: <h1>Game</h1>,
          chrome: 'app',
          auth: 'none',
          children: [{ path: 'versions', element: <h1>Versions</h1> }],
        },
      },
    });
    const router = createMemoryRouter(routes, { initialEntries: ['/g/game'] });

    render(<RouterProvider router={router} />);

    expect(document.querySelector('.app-chrome')).toHaveClass('is-game-playing');
    await router.navigate('/g/game?mode=edit');
    await waitFor(() => expect(document.querySelector('.app-chrome')).not.toHaveClass('is-game-playing'));
    await router.navigate('/g/game/versions');
    await waitFor(() => expect(document.querySelector('.app-chrome')).not.toHaveClass('is-game-playing'));
  });

  it.each(['/g/game', '/g/game?mode=play', '/play/game'])(
    'suppresses Play toast actions during gameplay at %s',
    async (path) => {
      const routes = collectScreenRoutes({
        '../routes/game/route.tsx': {
          route: { path: '/g/:gameId', element: <h1>Game</h1>, chrome: 'app', auth: 'none' },
        },
        '../routes/play/route.tsx': {
          route: { path: '/play/:ref', element: <h1>Play</h1>, chrome: 'app', auth: 'none' },
        },
      });
      const router = createMemoryRouter(routes, { initialEntries: ['/g/game?mode=edit'] });
      render(<RouterProvider router={router} />);
      expect(renderToasts.mock.lastCall?.[0].playActions).toBe(true);

      await router.navigate(path);
      await waitFor(() => expect(renderToasts.mock.lastCall?.[0].playActions).toBe(false));
    },
  );

  it('retries a crashed screen', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let crashing = true;
    function RecoverableScreen() {
      if (crashing) throw new Error('broken screen');
      return <h1>Games</h1>;
    }

    const routes = collectScreenRoutes({
      '../routes/games/route.tsx': {
        route: {
          path: '/games',
          element: <RecoverableScreen />,
          chrome: 'app',
          auth: 'none',
        },
      },
    });
    const router = createMemoryRouter(routes, { initialEntries: ['/games'] });
    render(<RouterProvider router={router} />);

    expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible();
    crashing = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('heading', { name: 'Games' })).toBeVisible();
  });

  it('keeps screen state across search-only navigation', async () => {
    const routes = collectScreenRoutes({
      '../routes/new/route.tsx': {
        route: {
          path: '/new',
          element: <StatefulScreen />,
          chrome: 'app',
          auth: 'none',
        },
      },
    });
    const router = createMemoryRouter(routes, { initialEntries: ['/new?step=genre'] });
    render(<RouterProvider router={router} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Adventure' }));
    expect(screen.getByRole('button', { name: 'Adventure' })).toHaveAttribute('aria-pressed', 'true');

    await router.navigate('/new?step=vibe');

    expect(await screen.findByText('?step=vibe')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Adventure' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('preserves the games screen while spotlight selection changes', async () => {
    const routes = collectScreenRoutes({
      '../routes/all/route.tsx': {
        route: { path: '/all', element: <StatefulScreen />, chrome: 'app', auth: 'none' },
      },
    });
    const router = createMemoryRouter(routes, { initialEntries: ['/all?spotlight=g_1'] });
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Adventure' }));
    await router.navigate('/all?spotlight=g_2');
    expect(await screen.findByText('?spotlight=g_2')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Adventure' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('resets screen state when the same route selects another game', async () => {
    const routes = collectScreenRoutes({
      '../routes/games/route.tsx': {
        route: {
          path: '/games',
          element: <StatefulScreen />,
          chrome: 'app',
          auth: 'none',
        },
      },
    });
    const router = createMemoryRouter(routes, { initialEntries: ['/games?spotlight=g_1'] });
    render(<RouterProvider router={router} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Adventure' }));
    expect(screen.getByRole('button', { name: 'Adventure' })).toHaveAttribute('aria-pressed', 'true');

    await router.navigate('/games?spotlight=g_2');

    expect(await screen.findByText('?spotlight=g_2')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Adventure' })).toHaveAttribute('aria-pressed', 'false');
  });
});

function BrokenPicker(): never {
  throw new Error('broken picker');
}

function BareMenuConsumer() {
  const menu = useGameMenu();
  return (
    <button type="button" onClick={() => menu.setOpen((open) => !open)}>
      {menu.open ? 'Close' : 'Open'} fixture menu
    </button>
  );
}

function StatefulScreen() {
  const [selected, setSelected] = useState(false);
  const location = useLocation();
  return (
    <>
      <button type="button" aria-pressed={selected} onClick={() => setSelected(true)}>
        Adventure
      </button>
      <output>{location.search}</output>
    </>
  );
}
