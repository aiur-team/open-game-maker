import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';

import { GameMenuProvider } from '../../../app/GameMenu';
import { resetLocalReviewDrafts } from '../../../components/asset-browser/local-reviews';
import { AllowlistScreen } from './AllowlistScreen';

const calls = vi.hoisted(() => ({
  stage: vi.fn(),
  openChat: vi.fn(),
  session: null as { user: { id: string } } | null,
}));
vi.mock('../../../lib/api/session', () => ({ useSession: () => ({ data: calls.session }) }));
vi.mock('../../../features/build-chat/asset-draft', async (original) => ({
  ...(await original<object>()),
  editorAssetDraftKey: (game: string, branch: string) => `edit:${game}:${branch}`,
  stageChatAssets: calls.stage,
}));
vi.mock('../../../features/build-chat/dock', () => ({ useDock: { getState: () => ({ startEdit: calls.openChat }) } }));
afterEach(() => {
  cleanup();
  resetLocalReviewDrafts();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const Editor = () => <p data-address={useLocation().search}>Editor</p>;

function visit(path = '/g/game/assets', readOnly = false, jobBranch?: string, ownerId?: string, allowed = ['knight']) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const tile = {
        id: 'knight',
        title: 'Knight',
        kind: 'sprite',
        pack: { id: 'pack', title: 'Pack' },
        license: 'CC0-1.0',
        rights: { uses: ['in-game'], attribution: null },
        previews: {},
        usedIn: [
          { game: 'sample', file: 'src/level.ts', line: 7 },
          { game: 'other', file: 'src/other.ts', line: 11 },
        ],
      };
      if (url.endsWith('/assets/allowlist')) return Response.json({ assets: allowed.map((id) => ({ id })) });
      if (url === '/api/catalog/browser')
        return Response.json({
          trail: [],
          categories: [],
          packs: {},
          assets: allowed.length ? [tile] : [],
          nextCursor: null,
        });
      if (url.startsWith('/api/catalog/assets/')) return Response.json(tile);
      if (url === '/api/catalog/style-families') return Response.json([]);
      return Response.json({ id: 'game', title: 'Sample', slug: 'sample', canEdit: true, ownerId });
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GameMenuProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/g/:gameId" element={<Outlet context={{ readOnly, jobBranch }} />}>
              <Route index element={<Editor />} />
              <Route path="assets" element={<AllowlistScreen />}>
                <Route path="scope" element={null} />
              </Route>
            </Route>
          </Routes>
        </MemoryRouter>
      </GameMenuProvider>
    </QueryClientProvider>,
  );
}

it('opens the shared browser in Allowed scope and opens an asset with where this game uses it', async () => {
  visit();
  expect(await screen.findByRole('button', { name: 'Review Knight, thumbs up' }, { timeout: 15_000 })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Allowed', pressed: true })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Back' })).toHaveClass('ogm-glass-orb');
  expect(screen.getByRole('button', { name: 'Asset scope' })).toHaveClass('ogm-glass-orb');
  // The studio menu is hidden on this page, so a button for it opened nothing and paused the next game (#3645).
  expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Review Knight, thumbs up' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Knight' })).getByRole('button', { name: 'Details' }));
  expect(await screen.findByRole('heading', { name: 'Knight' })).toBeVisible();
  expect(screen.getByText('src/level.ts')).toBeVisible();
  expect(screen.queryByText('src/other.ts')).toBeNull();
});

it('leads to all assets when the game allows none yet', async () => {
  visit('/g/game/assets', false, undefined, undefined, []);
  const empty = await screen.findByText('No assets found.', {}, { timeout: 15_000 });
  fireEvent.click(within(empty).getByRole('button', { name: 'All assets' }));
  expect(screen.getByRole('button', { name: 'All assets', pressed: true })).toBeVisible();
});

it('does not load the assets behind the scope sheet for a visitor, who goes back to the game', () => {
  visit('/g/game/assets/scope', true);
  expect(screen.queryByText('Loading assets…')).toBeNull();
  expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('/catalog/'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByText('Editor')).toBeVisible();
});

it('goes back to the game when the page was opened by its address', () => {
  visit();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByText('Editor')).toBeVisible();
});

it('stages IDs on the canonical main branch before opening chat', async () => {
  visit('/g/game/assets?v=b_main', false, 'main');
  fireEvent.click(await screen.findByRole('button', { name: 'All assets' }, { timeout: 15_000 }));
  fireEvent.click(screen.getByRole('button', { name: 'Select several' }));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Knight, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Attach to chat' }));
  expect(calls.stage).toHaveBeenCalledWith('edit:game:main', [
    expect.objectContaining({ id: 'knight', name: 'Knight' }),
  ]);
  expect(calls.openChat).toHaveBeenCalledWith({ gameId: 'game', branchId: 'main', title: 'Sample' });
  expect(screen.getByText('Editor')).toBeVisible();
});

it('returns to the scene and room of the editor that waits behind the page', async () => {
  const address = '?mode=edit&v=b_main&scene=cave&room=friends';
  visit(`/g/game/assets${address}`, false, 'main');
  fireEvent.click(await screen.findByRole('button', { name: 'Select several' }, { timeout: 15_000 }));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Knight, thumbs up' }, { timeout: 15_000 }));
  fireEvent.click(screen.getByRole('button', { name: 'Attach to chat' }));
  expect(screen.getByText('Editor')).toHaveAttribute('data-address', address);
});

it('queues a selection vote until Send updates the game and attaches it to chat', async () => {
  visit();
  fireEvent.click(await screen.findByRole('button', { name: 'Select several' }, { timeout: 15_000 }));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Knight, thumbs up' }, { timeout: 15_000 }));
  fireEvent.click(screen.getByRole('button', { name: 'Add a note to the selection' }));
  const vote = screen.getByRole('dialog', { name: '1 selected' });
  fireEvent.click(within(vote).getByRole('button', { name: 'Thumbs down' }));
  fireEvent.click(within(vote).getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const persisted = [
    '/api/v1/games/game/assets/allowlist/dislikes',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ ids: ['knight'], source: 'Game assets' }),
    }),
  ];
  expect(fetch).not.toHaveBeenCalledWith(...persisted);
  expect(calls.stage).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Review Knight, thumbs down' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Send 1 review to the agent' }));
  expect(await screen.findByText('Editor')).toBeVisible();
  expect(fetch).toHaveBeenCalledWith(...persisted);
  expect(calls.stage).toHaveBeenCalledWith('edit:game:main', [
    expect.objectContaining({ id: 'knight', review: 'avoid' }),
  ]);
});

it('saves a thumb and its note straight to the game on a copy, which has no chat', async () => {
  visit('/g/game/assets?v=preview');
  fireEvent.click(await screen.findByRole('button', { name: 'Select several' }, { timeout: 15_000 }));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Knight, thumbs up' }, { timeout: 15_000 }));
  expect(screen.queryByRole('button', { name: 'Attach to chat' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Add a note to the selection' }));
  const review = within(screen.getByRole('dialog', { name: '1 selected' }));
  fireEvent.click(review.getByRole('button', { name: 'Thumbs down' }));
  fireEvent.change(review.getByRole('textbox', { name: 'Note' }), { target: { value: 'Too dark' } });
  fireEvent.click(review.getByRole('button', { name: 'Done' }));
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/games/game/assets/allowlist/dislikes',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ ids: ['knight'], note: 'Too dark', source: 'Game assets' }),
      }),
    ),
  );
  expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
  expect(calls.stage).not.toHaveBeenCalled();
  expect(calls.openChat).not.toHaveBeenCalled();
});

it('does not open an edit draft when the route is read-only', async () => {
  visit('/g/game/assets', true);
  fireEvent.click(await screen.findByRole('button', { name: 'Select several' }, { timeout: 15_000 }));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Knight, thumbs up' }, { timeout: 15_000 }));
  expect(screen.queryByRole('button', { name: 'Attach to chat' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Thumbs down on the selection' })).toBeNull();
  expect(calls.stage).not.toHaveBeenCalled();
  expect(calls.openChat).not.toHaveBeenCalled();
});

it.each(['me', 'someone-else'])(
  'leads to the private chat for its owner only, in a game of %s (#3791)',
  async (owner) => {
    vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '1');
    calls.session = { user: { id: 'me' } };
    onTestFinished(() => {
      vi.unstubAllEnvs();
      calls.session = null;
    });
    visit('/g/game/assets', false, undefined, owner);
    fireEvent.click(await screen.findByRole('button', { name: 'Select several' }, { timeout: 15_000 }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Knight, thumbs up' }, { timeout: 15_000 }));
    expect(screen.queryAllByRole('button', { name: 'Attach to chat' })).toHaveLength(owner === 'me' ? 1 : 0);
    // Rating works the same without the chat.
    for (const name of ['Review Knight, thumbs up', 'Thumbs down on the selection', 'Add a note to the selection'])
      expect(screen.getByRole('button', { name })).toBeVisible();
  },
);
