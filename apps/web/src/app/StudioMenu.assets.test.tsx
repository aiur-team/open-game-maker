import { useMemo } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  MemoryRouter,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useSearchParams,
  type InitialEntry,
} from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { AllowlistScreen } from '../routes/game/allowlist/AllowlistScreen';
import { AssetScopeSheet } from '../routes/game/asset-scope/AssetScopeSheet';
import { loadSettings, saveSettings } from '../features/editor/hud/settings';
import { isMuted } from '../lib/sound/context';
import { GameMenuProvider, useGameMenuControls } from './GameMenu';
import { StudioMenu } from './StudioMenu';

const listed = vi.hoisted(() => ({ canEdit: true, title: 'Castle', id: 'g1' }));
vi.mock('../components/asset-browser/AssetBrowser', () => ({ AssetBrowser: () => null }));
vi.mock('../routes/games/useGames', () => ({
  useGames: () => ({ data: [{ ownerId: 'me', canManageAccess: true, ...listed }] }),
}));
vi.mock('../features/build-chat/jobs', () => ({
  isTerminal: () => false,
  useMyJobs: () => ({ jobs: [], active: [], games: [{ id: 'g1', title: 'Castle', ownerId: 'me' }] }),
  setJobPaused: vi.fn(),
}));
vi.mock('../features/worker-builds/useWorkers', () => ({ useWorkers: () => ({ workers: [], feeds: [] }) }));
vi.mock('../features/worker-builds/useAdminReviewGames', () => ({ useAdminReviewGames: () => ({}) }));
vi.mock('../features/worker-builds/useWorkerReviews', () => ({ useWorkerReviews: () => ({ reviews: [] }) }));
vi.mock('../features/worker-builds/usePastTickets', () => ({ usePastTickets: () => ({ tickets: [] }) }));
vi.mock('../features/game-menu/family/useActivity', () => ({ useActivity: () => ({ rows: [] }) }));
vi.mock('../features/game-menu/useTasks', () => ({ useTasks: () => ({ tasks: [], denied: false }) }));
vi.mock('../features/commands-inbox/commands', () => ({
  useCreatorCommands: () => ({ commands: [], sessions: [] }),
}));
vi.mock('../features/executor-thread/thread', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../features/executor-thread/thread')>()),
  useThreadAccess: () => false,
}));
vi.mock('../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'me' } } }) }));
vi.mock('../routes/admin/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../routes/admin/api')>()),
  useAdminMe: () => ({ data: { platformRole: 'none', capability: 'creator' }, attested: true }),
}));

const nothing = { artists: [], styles: [], packs: [], subpacks: [] };
const answers: Record<string, unknown> = {
  '/access': { users: [] },
  '/assets/scope': { scope: { version: 1, include: nothing, exclude: nothing }, artists: [], styles: [], packs: [] },
  '/games/g1': { id: 'g1', title: 'Castle', canEdit: true },
};

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      Response.json(Object.entries(answers).find(([path]) => url.endsWith(path))?.[1] ?? {}),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Object.assign(listed, { canEdit: true, id: 'g1' });
});

/** The editor keeps running behind the assets pages, which render inside it. */
function Editor() {
  const { pathname, search } = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const openScene = () => setSearchParams([...searchParams, ['scene', 'cave']], { replace: true });
  useGameMenuControls(useMemo(() => ({ actions: [], extras: [], editorGameId: 'g1' }), []));
  return (
    <>
      <output>{pathname + search}</output>
      <button onClick={openScene}>New scene is ready</button>
      <Outlet />
    </>
  );
}

function Settings() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>Browser back</button>;
}

/** The last entry is the page on screen; the others are the browser history behind it. */
function openEditor(...entries: InitialEntry[]) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GameMenuProvider>
        <MemoryRouter initialEntries={entries}>
          <StudioMenu />
          <Routes>
            <Route path="/g/:gameId" element={<Editor />}>
              <Route path="assets" element={<AllowlistScreen />}>
                <Route path="scope" element={<AssetScopeSheet />} />
              </Route>
            </Route>
            <Route path="/settings" element={<Settings />} />
          </Routes>
        </MemoryRouter>
      </GameMenuProvider>
    </QueryClientProvider>,
  );
}

const editor = '/g/g1?mode=edit&v=b_boss';
const grid = () => within(screen.getByRole('dialog', { name: 'Menu' }));
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

it('opens the allowed assets from the editor menu, and Back opens that menu again after a look at the scope', async () => {
  openEditor(editor);
  press('Menu');
  fireEvent.click(grid().getByRole('button', { name: 'Assets' }));
  expect(screen.getByRole('heading', { name: 'Allowed assets' })).toBeVisible();
  expect(screen.queryByRole('dialog', { name: 'Menu' })).toBeNull();
  // The branch and edit mode stay on the address, or the editor behind the page would restart as a play session.
  expect(screen.getByText('/g/g1/assets?mode=edit&v=b_boss')).toBeVisible();
  press('Asset scope');
  expect(await screen.findByRole('dialog', { name: 'Allowed assets' })).toBeVisible();
  expect(screen.getByText('/g/g1/assets/scope?mode=edit&v=b_boss')).toBeVisible();
  fireEvent.keyDown(screen.getByRole('dialog', { name: 'Allowed assets' }), { key: 'Escape' });
  expect(screen.getByRole('heading', { name: 'Allowed assets' })).toBeVisible();
  expect(screen.getByText('/g/g1/assets?mode=edit&v=b_boss')).toBeVisible();
  press('Back');
  expect(screen.getByText(editor)).toBeVisible();
  expect(grid().getByRole('button', { name: 'Assets' })).toBeVisible();
  fireEvent.click(grid().getByRole('button', { name: 'Close menu' }));
  expect(screen.queryByRole('dialog', { name: 'Menu' })).toBeNull();
}, 15_000);

it('goes back to where the editor is now when it opened a scene behind the page', () => {
  openEditor(editor);
  press('Menu');
  fireEvent.click(grid().getByRole('button', { name: 'Assets' }));
  press('New scene is ready');
  press('Back');
  expect(screen.getByText(`${editor}&scene=cave`)).toBeVisible();
});

it('leaves the menu closed when browser history returns to the page Back once landed on', () => {
  openEditor({ pathname: '/g/g1', search: '?mode=edit', state: { restoreCog: 'g1' } }, '/settings');
  press('Browser back');
  expect(screen.getByText('/g/g1?mode=edit')).toBeVisible();
  expect(screen.queryByRole('dialog', { name: 'Menu' })).toBeNull();
});

it.each([
  ['after Access', {}, ['Activity', 'Versions', 'Forks', 'Access', 'Assets']],
  ['to an editor whose games list does not hold this game', { id: 'g2' }, ['Activity', 'Versions', 'Forks', 'Assets']],
  ['not for a game that can no longer be edited', { canEdit: false }, ['Activity', 'Versions', 'Forks', 'Access']],
])('shows Assets %s', (_, game, tiles) => {
  Object.assign(listed, game);
  openEditor(editor);
  press('Menu');
  expect([...document.querySelectorAll('.mf-tile')].map((tile) => tile.textContent)).toEqual(tiles);
});

it('has one Mute with the Play menu, for the app, the game and its songs', () => {
  openEditor(editor);
  press('Menu');
  fireEvent.click(grid().getByRole('button', { name: 'Sound' }));
  const both = () => [isMuted(), loadSettings().mute];
  expect(both()).toEqual([false, false]);
  fireEvent.click(grid().getByRole('button', { name: 'Mute' }));
  expect(both()).toEqual([true, true]);
  fireEvent.click(grid().getByRole('button', { name: 'Mute' }));
  expect(both()).toEqual([false, false]);
  act(() => void saveSettings({ ...loadSettings(), mute: true }));
  expect(both()).toEqual([true, true]);
  expect(grid().getByRole('button', { name: 'Mute' })).toHaveAttribute('aria-pressed', 'true');
  /* Another setting changes nothing about it. */
  act(() => void saveSettings({ ...loadSettings(), textScale: 1.5 }));
  expect(both()).toEqual([true, true]);
  fireEvent.click(grid().getByRole('button', { name: 'Mute' }));
  expect(both()).toEqual([false, false]);
});
