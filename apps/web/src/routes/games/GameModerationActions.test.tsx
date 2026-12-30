import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { GameMenuProvider } from '../../app/GameMenu';
import { clearViewAs, setViewAs } from '../../lib/api/view-as';
import { adminKeys } from '../admin/api';
import { GamesScreen } from './GamesScreen';
import type { GameSummary } from './types';
import { rememberModerationGame } from './useModerationDirectory';
import { loadAllWindows } from '../../test/load-screens';

beforeAll(loadAllWindows);

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'moderator' }, session: { id: 'session' } } }),
}));
vi.mock('./RequestButton', () => ({ RequestButton: () => null }));
vi.mock('../../lib/sound', () => ({ set: vi.fn(), getVolume: () => 1, status: () => 'on', onChange: () => () => {} }));

const game: GameSummary = {
  id: 'game',
  title: 'Moon Garden',
  ownerId: 'someone-else',
  repo: null,
  createdAt: '2026-12-10T00:00:00Z',
  canManageRelease: true,
  releaseState: 'coming_soon',
};
const earlyAccessPath = '/api/v1/admin/games/game/early-access';
const testerEmail = 'tester@example.test';

function BrowserBack() {
  const navigate = useNavigate();
  return (
    <>
      <button onClick={() => void navigate(-1)}>Browser back</button>
      <button onClick={() => void navigate(1)}>Browser forward</button>
    </>
  );
}

function openGames(
  platformRole: 'admin' | 'maintainer' | 'qa' | 'none',
  selectedGame = game,
  delistedGames: GameSummary[] = [],
  options: {
    entry?: string;
    jobsReady?: Promise<void>;
    failFirstDirectoryRequest?: boolean;
    failFirstRelistRefresh?: boolean;
    failFirstReleaseRefresh?: boolean;
    staleTime?: number;
    testerIds?: string[];
    failTesterRemoval?: boolean;
    testerRemovalReady?: Promise<void>;
    publishedVersion?: string | null;
  } = {},
) {
  const testerIds = new Set(options.testerIds);
  let gameRecord = selectedGame;
  let failDirectory = options.failFirstDirectoryRequest;
  let failLibrary = false;
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path === '/api/v1/me') return Response.json({ user: { id: 'moderator' }, capability: 'creator', platformRole });
    if (path === '/api/v1/games') {
      if (failLibrary) {
        failLibrary = false;
        return new Response(null, { status: 500 });
      }
      return Response.json({ games: gameRecord.delistedAt ? [] : [gameRecord] });
    }
    if (path === '/api/v1/admin/budget') {
      return Response.json({ accounts: [{ userId: 'Tester', email: testerEmail }] });
    }
    if (path === '/api/v1/admin/games?includeDelisted=1') {
      if (failDirectory) {
        failDirectory = false;
        return new Response(null, { status: 500 });
      }
      return Response.json({
        games: [...delistedGames, { ...gameRecord, publishedVersion: options.publishedVersion }],
      });
    }
    if (path === '/api/v1/games/game' && init?.method === 'PATCH') {
      const { releaseState } = JSON.parse(String(init.body)) as Pick<GameSummary, 'releaseState'>;
      gameRecord = { ...gameRecord, releaseState };
      failLibrary = options.failFirstReleaseRefresh ?? false;
      return Response.json(gameRecord);
    }
    if (path === '/api/v1/games/game/access') {
      return Response.json({
        users: ['Tester', 'Player'].map((name) => ({
          email: `${name.toLowerCase()}@example.test`,
          userId: name,
          name,
          role: 'player',
          access: gameRecord.releaseState === 'released' || testerIds.has(name) ? 'play' : 'hide',
        })),
      });
    }
    if (path.includes('/api/v1/jobs')) {
      await options.jobsReady;
      return Response.json({ jobs: [] });
    }
    if (path.endsWith('/branches')) return Response.json({ branches: [] });
    if (path.endsWith('/commands')) return Response.json({ commands: [] });
    if (path === '/api/v1/admin/games/game/delist' && init?.method === 'POST') {
      gameRecord = { ...gameRecord, delistedAt: '2026-12-12T00:00:00Z' };
      return Response.json(gameRecord);
    }
    if (path === '/api/v1/admin/games/game/relist' && init?.method === 'POST') {
      gameRecord = { ...gameRecord, delistedAt: null };
      failLibrary = options.failFirstRelistRefresh ?? false;
      return Response.json(gameRecord);
    }
    if (path === earlyAccessPath && (init?.method ?? 'GET') === 'GET') {
      return Response.json({ userIds: [...testerIds] });
    }
    if (path === earlyAccessPath && init?.method === 'POST') {
      const { email } = JSON.parse(String(init.body)) as { email: string };
      if (email !== testerEmail) return new Response(null, { status: 404 });
      testerIds.add('Tester');
      return new Response(null, { status: 204 });
    }
    if (path.startsWith(`${earlyAccessPath}/`) && init?.method === 'DELETE') {
      await options.testerRemovalReady;
      if (options.failTesterRemoval) return new Response(null, { status: 500 });
      testerIds.delete(decodeURIComponent(path.slice(earlyAccessPath.length + 1)));
      return new Response(null, { status: 204 });
    }
    return Response.json({});
  });
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  vi.stubGlobal('scrollTo', vi.fn());
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: options.staleTime } } })}
    >
      <MemoryRouter initialEntries={['/all', options.entry ?? '/all?spotlight=game']}>
        <BrowserBack />
        <GameMenuProvider>
          <GamesScreen />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return fetcher;
}

async function openCog() {
  fireEvent.click(await screen.findByRole('button', { name: 'Moon Garden settings' }));
}

async function openSettings() {
  await openCog();
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
}

afterEach(() => {
  cleanup();
  clearViewAs();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it.each(['admin', 'maintainer'] as const)(
  'lets an attested %s manage a coming-soon game from its Settings',
  async (role) => {
    const fetcher = openGames(role);
    await openSettings();
    fireEvent.click(screen.getByRole('button', { name: 'Grant access' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Grant early access?' });
    fireEvent.change(within(dialog).getByLabelText('Tester email'), { target: { value: 'tester@example.test' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(fetcher).toHaveBeenCalledWith(
      '/api/v1/admin/games/game/early-access',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ email: 'tester@example.test' }) }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Flag abuse' }));
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'spam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(fetcher).toHaveBeenCalledWith(
      '/api/v1/admin/games/game/flag-abuse',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ reason: 'spam' }) }),
    );

    const delist = screen.getByRole('button', { name: 'Delist' });
    delist.focus();
    fireEvent.click(delist);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    const spotlight = screen.getByRole('region', { name: 'Moon Garden spotlight' });
    expect(await within(spotlight).findByText('Delisted')).toBeVisible();
    expect(fetcher).toHaveBeenCalledWith(
      '/api/v1/admin/games/game/delist',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Delist' })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Flag abuse' })).toHaveFocus());
    fireEvent.click(screen.getByRole('button', { name: 'Flag abuse' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(fetcher).toHaveBeenCalledWith(
      '/api/v1/admin/games/game/flag-abuse',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ reason: 'harmful' }) }),
    );
  },
);

it('closes the confirmation immediately when history leaves the selected game', async () => {
  openGames('admin');
  await openSettings();
  fireEvent.click(screen.getByRole('button', { name: 'Delist' }));
  expect(screen.getByRole('alertdialog', { name: 'Delist this game?' })).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Browser back' }));

  expect(document.querySelector('.game-cell-exiting')).toBeInTheDocument();
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});

it('relists only after confirmation and keeps the same Settings open', async () => {
  const fetcher = openGames('admin', { ...game, delistedAt: '2026-12-12T00:00:00Z', releaseState: 'released' });
  await openSettings();
  const spotlight = screen.getByRole('region', { name: 'Moon Garden spotlight' });
  const relistPath = '/api/v1/admin/games/game/relist';
  const libraryReads = () => fetcher.mock.calls.filter(([path]) => path === '/api/v1/games').length;
  expect(within(spotlight).getByText('Delisted')).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Relist' }));
  const dialog = screen.getByRole('alertdialog', { name: 'Relist this game?' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(fetcher).not.toHaveBeenCalledWith(relistPath, expect.objectContaining({ method: 'POST' }));
  expect(within(spotlight).getByText('Delisted')).toBeVisible();

  const readsBeforeRelist = libraryReads();
  fireEvent.click(screen.getByRole('button', { name: 'Relist' }));
  fireEvent.click(
    within(screen.getByRole('alertdialog', { name: 'Relist this game?' })).getByRole('button', { name: 'Confirm' }),
  );
  expect(await screen.findByRole('button', { name: 'Delist' })).toBeVisible();
  expect(fetcher).toHaveBeenCalledWith(relistPath, expect.objectContaining({ method: 'POST', body: undefined }));
  await waitFor(() => expect(libraryReads()).toBeGreaterThan(readsBeforeRelist));
  expect(screen.getByRole('region', { name: 'Moon Garden spotlight' })).toBe(spotlight);
  expect(within(spotlight).queryByText('Delisted')).not.toBeInTheDocument();
});

it('keeps Settings open after relisting when the library refresh fails', async () => {
  openGames('admin', { ...game, delistedAt: '2026-12-12T00:00:00Z' }, [], { failFirstRelistRefresh: true });
  await openSettings();
  const spotlight = screen.getByRole('region', { name: 'Moon Garden spotlight' });

  fireEvent.click(screen.getByRole('button', { name: 'Relist' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

  expect(await screen.findByText('Couldn’t refresh the library.')).toBeVisible();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Delist' })).toBeEnabled());
  expect(screen.getByRole('region', { name: 'Moon Garden spotlight' })).toBe(spotlight);
  expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();

  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled());
  expect(screen.getByRole('button', { name: 'Delist' })).toBeEnabled();
});

it('shows the confirmed release state when the library keeps its stale game after a refresh error', async () => {
  openGames('admin', game, [], { failFirstReleaseRefresh: true });
  await openSettings();
  fireEvent.click(screen.getByRole('button', { name: 'Release' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

  expect(await screen.findByText('Couldn’t refresh the library.')).toBeVisible();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Coming Soon' })).toBeEnabled());
  expect(screen.queryByRole('button', { name: 'Grant access' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();

  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled());
  expect(screen.getByRole('button', { name: 'Coming Soon' })).toBeEnabled();
});

it('refreshes a cached Access list after granting early access and releasing the game', async () => {
  openGames('admin', { ...game, ownerId: 'moderator', canManageAccess: true }, [], { staleTime: 10_000 });
  await openCog();
  const back = () => fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  const showTool = (name: 'Settings' | 'Access') =>
    fireEvent.click(screen.getByRole('button', { name: new RegExp(name) }));
  const access = async (name: 'Tester' | 'Player', mode: 'Hide' | 'Play') => {
    const group = await screen.findByRole('group', { name: `${name} access` });
    const choice = within(group).getByRole('button', { name: mode });
    await waitFor(() => expect(choice).toHaveAttribute('aria-pressed', 'true'));
  };
  const confirm = () => fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

  showTool('Access');
  await access('Tester', 'Hide');
  back();
  showTool('Settings');
  fireEvent.click(screen.getByRole('button', { name: 'Grant access' }));
  expect(await screen.findByText('No early-access testers yet.')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Tester email'), { target: { value: testerEmail } });
  confirm();
  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
  back();
  showTool('Access');
  await access('Tester', 'Play');
  await access('Player', 'Hide');

  back();
  showTool('Settings');
  fireEvent.click(screen.getByRole('button', { name: 'Grant access' }));
  expect(await screen.findByRole('button', { name: `Remove early access for ${testerEmail}` })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  fireEvent.click(screen.getByRole('button', { name: 'Release' }));
  confirm();
  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
  back();
  showTool('Access');
  await access('Player', 'Play');
});

it('lists existing testers and refreshes both lists after confirmed removal', async () => {
  const fetcher = openGames('admin', { ...game, ownerId: 'moderator', canManageAccess: true }, [], {
    testerIds: ['Tester', 'u_missing'],
    staleTime: 10_000,
  });
  await openCog();
  fireEvent.click(screen.getByRole('button', { name: /Access/ }));
  const access = await screen.findByRole('group', { name: 'Tester access' });
  expect(within(access).getByRole('button', { name: 'Play' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  fireEvent.click(screen.getByRole('button', { name: 'Grant access' }));

  const list = await screen.findByRole('list', { name: 'Early-access testers' });
  const removeTester = () => screen.findByRole('button', { name: `Remove early access for ${testerEmail}` });
  expect(within(list).getByRole('button', { name: 'Remove early access for u_missing' })).toBeVisible();
  const readTesters = () =>
    fetcher.mock.calls.filter(([path, init]) => path === earlyAccessPath && (init?.method ?? 'GET') === 'GET').length;
  expect(readTesters()).toBeGreaterThan(0);

  fireEvent.click(await removeTester());
  const confirmation = screen.getByRole('alertdialog', { name: 'Remove early access?' });
  expect(screen.getAllByRole('alertdialog')).toHaveLength(1);
  expect(within(confirmation).getByText(testerEmail)).toBeVisible();
  fireEvent.click(within(confirmation).getByRole('button', { name: 'Cancel' }));
  expect(fetcher).not.toHaveBeenCalledWith(`${earlyAccessPath}/Tester`, expect.objectContaining({ method: 'DELETE' }));

  fireEvent.click(await removeTester());
  const readsBeforeRemove = readTesters();
  fireEvent.click(screen.getByRole('button', { name: 'Remove access' }));
  const grant = await screen.findByRole('alertdialog', { name: 'Grant early access?' });
  const remaining = await within(grant).findByRole('list', { name: 'Early-access testers' });
  expect(within(remaining).getByText('u_missing')).toBeVisible();
  expect(within(remaining).queryByText(testerEmail)).not.toBeInTheDocument();
  expect(fetcher).toHaveBeenCalledWith(`${earlyAccessPath}/Tester`, expect.objectContaining({ method: 'DELETE' }));
  expect(readTesters()).toBeGreaterThan(readsBeforeRemove);

  fireEvent.click(within(grant).getByRole('button', { name: 'Cancel' }));
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  fireEvent.click(screen.getByRole('button', { name: /Access/ }));
  const refreshed = await screen.findByRole('group', { name: 'Tester access' });
  await waitFor(() =>
    expect(within(refreshed).getByRole('button', { name: 'Hide' })).toHaveAttribute('aria-pressed', 'true'),
  );
});

it('keeps a failed removal open with its tester and retry action', async () => {
  openGames('admin', game, [], { testerIds: ['Tester'], failTesterRemoval: true });
  await openSettings();
  fireEvent.click(screen.getByRole('button', { name: 'Grant access' }));
  fireEvent.click(await screen.findByRole('button', { name: `Remove early access for ${testerEmail}` }));
  const confirmation = screen.getByRole('alertdialog', { name: 'Remove early access?' });
  fireEvent.click(within(confirmation).getByRole('button', { name: 'Remove access' }));

  expect(await within(confirmation).findByRole('alert')).toHaveTextContent('Couldn’t remove early access. Try again.');
  expect(within(confirmation).getByText(testerEmail)).toBeVisible();
  expect(within(confirmation).getByRole('button', { name: 'Remove access' })).toBeEnabled();
});

it('keeps a new confirmation open when an earlier tester removal finishes', async () => {
  let finishRemoval!: () => void;
  const testerRemovalReady = new Promise<void>((resolve) => {
    finishRemoval = resolve;
  });
  const fetcher = openGames('admin', game, [], { testerIds: ['Tester'], testerRemovalReady });
  await openSettings();
  fireEvent.click(screen.getByRole('button', { name: 'Grant access' }));
  fireEvent.click(await screen.findByRole('button', { name: `Remove early access for ${testerEmail}` }));
  fireEvent.click(screen.getByRole('button', { name: 'Remove access' }));
  expect(await screen.findByRole('button', { name: 'Saving…' })).toBeDisabled();

  fireEvent.click(screen.getByRole('button', { name: 'Browser back' }));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Browser forward' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Delist' }));

  const countTesterReads = () => fetcher.mock.calls.filter(([path]) => path === earlyAccessPath).length;
  const readsBeforeRemoval = countTesterReads();
  await act(async () => finishRemoval());
  expect(countTesterReads()).toBeGreaterThan(readsBeforeRemoval);
  expect(screen.getByRole('alertdialog', { name: 'Delist this game?' })).toBeVisible();
});
it.each(['none', 'qa'] as const)('hides Settings moderation from an owner with role %s', async (role) => {
  const fetcher = openGames(role, { ...game, ownerId: 'moderator', canManageAccess: true });
  await openCog();
  expect(screen.queryByRole('button', { name: 'Settings' })).not.toBeInTheDocument();
  if (role === 'qa') expect(screen.queryByRole('button', { name: 'Access' })).not.toBeInTheDocument();
  expect(fetcher).not.toHaveBeenCalledWith('/api/v1/admin/games?includeDelisted=1', expect.anything());
});
it.each([
  ['1.2.0', '1.2.0'],
  [null, 'Not published'],
])('shows the staff directory published version %s in the selected game Settings', async (publishedVersion, label) => {
  openGames('admin', { ...game, ownerId: 'moderator' }, [], { publishedVersion });
  await openSettings();
  const rows = within(await screen.findByRole('group', { name: 'Settings' })); // one list, not a card each
  expect([rows.getByText('Published version'), rows.getByText(label), rows.getByText('Delist')]).toHaveLength(3);

  act(() => setViewAs('moderator', 'creator'));
  expect(screen.queryByText('Published version')).not.toBeInTheDocument();
  expect(screen.queryByText(label)).not.toBeInTheDocument();
});

it('keeps a newer staff version when updating an older selected moderation snapshot', async () => {
  const client = new QueryClient();
  const scope = { userId: 'moderator', sessionId: 'session' };
  const directory = [...adminKeys.games(), 'moderation-directory', scope.userId, scope.sessionId];
  client.setQueryData(directory, [{ ...game, publishedVersion: '1.2.0' }]);

  const selected = { ...game, releaseState: 'released' as const, publishedVersion: '1.0.0' };
  await rememberModerationGame(client, scope, selected);

  expect(client.getQueryData(directory)).toEqual([{ ...selected, publishedVersion: '1.2.0' }]);
});

it('includes previously delisted games for staff and drops them in View as Maker', async () => {
  openGames('maintainer', game, [{ ...game, id: 'older', title: 'Old game', delistedAt: '2026-12-11T00:00:00Z' }]);
  expect(await screen.findByRole('button', { name: 'Old game: Delisted' })).toBeVisible();
  act(() => setViewAs('moderator', 'creator'));
  expect(screen.queryByRole('button', { name: 'Old game: Delisted' })).not.toBeInTheDocument();
});

it('lets staff retry the delisted directory while the active library is available', async () => {
  openGames('maintainer', game, [{ ...game, id: 'older', title: 'Old game', delistedAt: '2026-12-11T00:00:00Z' }], {
    failFirstDirectoryRequest: true,
  });
  expect(await screen.findByRole('region', { name: 'Moon Garden spotlight' })).toBeVisible();
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('button', { name: 'Old game: Delisted' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
});

it('automatically opens the active game and keeps a newer delisted game selectable', async () => {
  const getComputedStyle = window.getComputedStyle.bind(window);
  const gridLayout = vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudoElement) => {
    const styles = getComputedStyle(element, pseudoElement);
    if (!element.classList.contains('games-grid')) return styles;
    return new Proxy(styles, {
      get(target, property, receiver) {
        return property === 'gridTemplateColumns' ? '320px 320px' : Reflect.get(target, property, receiver);
      },
    });
  });
  let finishJobs!: () => void;
  const jobsReady = new Promise<void>((resolve) => {
    finishJobs = resolve;
  });
  try {
    openGames(
      'admin',
      game,
      [
        {
          ...game,
          id: 'newer',
          title: 'Newer game',
          createdAt: '2026-12-11T00:00:00Z',
          delistedAt: '2026-12-12T00:00:00Z',
        },
      ],
      { entry: '/all', jobsReady },
    );
    const delisted = await screen.findByRole('button', { name: 'Newer game: Delisted' });
    expect(screen.queryByRole('region', { name: /spotlight/ })).not.toBeInTheDocument();
    finishJobs();
    expect(await screen.findByRole('region', { name: 'Moon Garden spotlight' })).toBeVisible();
    fireEvent.click(delisted);
    expect(await screen.findByRole('region', { name: 'Newer game spotlight' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Newer game settings' })).toBeEnabled();
  } finally {
    finishJobs();
    gridLayout.mockRestore();
  }
});
it('drops privileged controls and their open confirmation when an admin views as Maker', async () => {
  openGames('admin');
  await openSettings();
  fireEvent.click(screen.getByRole('button', { name: 'Delist' }));
  expect(screen.getByRole('alertdialog', { name: 'Delist this game?' })).toBeVisible();
  act(() => setViewAs('moderator', 'creator'));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Settings' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Versions' })).not.toBeInTheDocument();
  await openCog();
  expect(screen.getByRole('button', { name: 'Forks' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Versions' })).not.toBeInTheDocument();
});
it('offers moderation on a released game without owner tools or early access', async () => {
  openGames('maintainer', { ...game, canManageRelease: false, releaseState: 'released' });
  await openCog();
  expect(screen.queryByRole('button', { name: 'Versions' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  expect(screen.getByRole('button', { name: 'Flag abuse' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Grant access' })).not.toBeInTheDocument();
});

it.each([
  ['creating', 'Creating'],
  ['failed', 'Setup failed'],
] as const)('lets staff moderate a game with %s setup without launching it', async (creationStatus, statusLabel) => {
  openGames('admin', { ...game, creationStatus, releaseState: 'released', canPlay: true, canEdit: true }, [], {
    entry: '/all?spotlight=other',
  });
  const tile = await screen.findByRole('button', { name: `Moon Garden: ${statusLabel}` });
  expect(tile).toBeEnabled();
  fireEvent.click(tile);
  await openSettings();

  expect(screen.getByRole('button', { name: 'Flag abuse' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Delist' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Coming Soon' }));
  fireEvent.click(
    within(screen.getByRole('alertdialog', { name: 'Mark Coming Soon?' })).getByRole('button', { name: 'Confirm' }),
  );
  expect(await screen.findByRole('button', { name: 'Grant access' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole('grid', { name: 'Your games' }), { key: 'Enter' });
  expect(screen.getByRole('region', { name: 'Moon Garden spotlight' })).toBeVisible();
});

it('lets a non-owner admin release a private coming-soon game and mark it Coming Soon again', async () => {
  const fetcher = openGames('admin', { ...game, visibility: 'private' });
  await openSettings();
  fireEvent.click(screen.getByRole('button', { name: 'Release' }));
  const release = screen.getByRole('alertdialog', { name: 'Release this game?' });
  fireEvent.click(within(release).getByRole('button', { name: 'Confirm' }));
  const comingSoon = await screen.findByRole('button', { name: 'Coming Soon' });
  expect(fetcher).toHaveBeenCalledWith(
    '/api/v1/games/game',
    expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ releaseState: 'released' }) }),
  );
  expect(screen.queryByRole('button', { name: 'Grant access' })).not.toBeInTheDocument();

  fireEvent.click(comingSoon);
  const markSoon = screen.getByRole('alertdialog', { name: 'Mark Coming Soon?' });
  fireEvent.click(within(markSoon).getByRole('button', { name: 'Confirm' }));
  expect(await screen.findByRole('button', { name: 'Grant access' })).toBeVisible();
  expect(fetcher).toHaveBeenCalledWith(
    '/api/v1/games/game',
    expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ releaseState: 'coming_soon' }) }),
  );
});
