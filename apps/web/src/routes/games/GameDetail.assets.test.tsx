import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { GameMenuProvider } from '../../app/GameMenu';
import { AllowlistScreen } from '../game/allowlist/AllowlistScreen';
import { AssetScopeSheet } from '../game/asset-scope/AssetScopeSheet';
import { GameDetail } from './GameDetail';
import type { GameSummary } from './types';

vi.mock('../../components/asset-browser/AssetBrowser', () => ({ AssetBrowser: () => null }));
vi.mock('../../features/commands-inbox/CommandsInbox', () => ({ CommandsInbox: () => null }));
vi.mock('../../features/game-menu/family/useActivity', () => ({ useActivity: () => ({ rows: [] }) }));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'me' } } }) }));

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
      Response.json(Object.entries(answers).find(([path]) => url.endsWith(path))?.[1] ?? {}, {
        headers: { 'x-ogm-user-id': 'me' },
      }),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Viewer = { game: Partial<GameSummary>; props: Partial<Parameters<typeof GameDetail>[0]> };
const owner: Viewer = {
  game: { ownerId: 'me', canEdit: true, canManageAccess: true },
  props: { canManage: true, canViewForks: true, allowDownload: true, onPlay: vi.fn(), onEdit: vi.fn() },
};

function openList({ game, props }: Viewer) {
  function List() {
    const { pathname, search, state } = useLocation();
    return (
      <>
        <output>{pathname + search}</output>
        <GameDetail
          game={{ id: 'g1', title: 'Castle', ownerId: 'someone', repo: null, createdAt: '', canPlay: true, ...game }}
          initialCogOpen={state?.restoreCog === 'g1'}
          onClose={vi.fn()}
          {...props}
        />
      </>
    );
  }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GameMenuProvider>
        <MemoryRouter initialEntries={['/all?spotlight=g1']}>
          <Routes>
            <Route path="/all" element={<List />} />
            <Route path="/g/:gameId/assets" element={<AllowlistScreen />}>
              <Route path="scope" element={<AssetScopeSheet />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </GameMenuProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Castle settings' }));
}

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

it('opens the allowed assets from the game list cog, and Back opens that cog again after a look at the scope', async () => {
  openList(owner);
  press('Assets');
  expect(screen.getByRole('heading', { name: 'Allowed assets' })).toBeVisible();
  press('Asset scope');
  expect(await screen.findByRole('dialog', { name: 'Allowed assets' })).toBeVisible();
  press('Back');
  expect(screen.queryByRole('dialog', { name: 'Allowed assets' })).toBeNull();
  expect(screen.getByRole('heading', { name: 'Allowed assets' })).toBeVisible();
  press('Back');
  expect(screen.getByText('/all?spotlight=g1')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Castle settings' })).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('button', { name: 'Assets' })).toBeVisible();
}, 15_000);

it.each<[string, Viewer, string[]]>([
  ['the owner', owner, ['Activity', 'Versions', 'Forks', 'Access', 'Assets', 'Download']],
  [
    'someone the owner gave Edit access',
    { game: { canEdit: true }, props: { canViewForks: true, onEdit: vi.fn() } },
    ['Forks', 'Assets'],
  ],
  ['a player', { game: { canEdit: false }, props: { canViewForks: true } }, ['Forks']],
])('gives %s the tiles they may use', (_, viewer, tiles) => {
  openList(viewer);
  expect([...document.querySelectorAll('.mf-tile')].map((tile) => tile.textContent)).toEqual(tiles);
});
