import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { GameMenuProvider } from './GameMenu';
import { StudioMenu } from './StudioMenu';

const api = vi.hoisted(() => ({
  signOut: vi.fn(async () => ({})),
  role: { platformRole: 'none', capability: 'player' },
}));

vi.mock('../features/build-chat/jobs', () => ({
  isTerminal: () => false,
  useMyJobs: () => ({ jobs: [], active: [], games: [] }),
  setJobPaused: vi.fn(),
}));
vi.mock('../features/worker-builds/useWorkers', () => ({ useWorkers: () => ({ workers: [], feeds: [] }) }));
vi.mock('../lib/api/auth', () => ({ signOut: api.signOut }));
vi.mock('../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'u_player' } } }) }));
vi.mock('../routes/admin/api', () => ({ useAdminMe: () => ({ data: api.role, attested: true }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  api.role = { platformRole: 'none', capability: 'player' };
});

function openMenuAt(path: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <GameMenuProvider>
          <StudioMenu />
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  const menu = screen.getByRole('dialog', { name: 'Menu' });
  const controls = [...menu.querySelectorAll('button, a')];
  return { menu, names: controls.map((control) => control.getAttribute('aria-label') ?? control.textContent?.trim()) };
}

/*
 * Kevin, 2026-12-22, on the player's menu: "why does this menu differ from standard menu button menu? it shouldnt". A
 * player gets the makers' menu without the rows that need a maker, and signs out from here (#3775).
 */
it.each(['/all', '/games', '/all/catalogue', '/settings/account', '/g/game/assets'])(
  'gives a player on %s the menu everybody has, without a maker’s rows',
  async (path) => {
    const { menu, names } = openMenuAt(path);
    expect(names).toEqual([
      'Minerals unknown, Gas unknown',
      'Close menu',
      'Catalogue',
      'Report a bug',
      'Settings',
      'Sign out',
    ]);
    expect(within(menu).getByRole('link', { name: 'Catalogue' })).toHaveAttribute('href', '/all/catalogue');
    expect(within(menu).getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings');
    expect(within(menu).getByRole('button', { name: 'Close menu' })).toHaveFocus();
    fireEvent.click(within(menu).getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(api.signOut).toHaveBeenCalledOnce());
  },
);

it('takes a player’s bug report on the games list', () => {
  const { menu } = openMenuAt('/all');
  fireEvent.click(within(menu).getByRole('button', { name: 'Report a bug' }));
  expect(within(menu).getByRole('textbox')).toBeVisible();
});

it('keeps the creators’ rows, with Admin for an admin', () => {
  api.role = { platformRole: 'admin', capability: 'creator' };
  const { names } = openMenuAt('/all');
  expect(names.slice(names.indexOf('Catalogue'))).toEqual([
    'Catalogue',
    'Report a bug',
    'Settings',
    'Admin',
    'Sign out',
  ]);
});
