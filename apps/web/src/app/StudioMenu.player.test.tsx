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
  return { menu, names: shown(menu) };
}

const shown = (menu: HTMLElement) =>
  [...menu.querySelectorAll('button, a')]
    .filter((control) => !control.closest('[hidden]'))
    .map((control) => control.getAttribute('aria-label') ?? control.textContent?.trim());

/*
 * Kevin, 2026-12-22, on the player's menu: "why does this menu differ from standard menu button menu? it shouldnt". On
 * every screen a player gets the menu a maker has there, without the rows whose pages are for makers (#3968).
 */
it.each(['/all', '/games'])('gives a player on %s the makers’ list menu with the rows a player has', async (path) => {
  const { menu, names } = openMenuAt(path);
  expect(names).toEqual(['Close menu', 'Report a bug', 'Settings', 'Sign out']);
  expect(within(menu).getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings');
  expect(within(menu).getByRole('button', { name: 'Close menu' })).toHaveFocus();
  fireEvent.click(within(menu).getByRole('button', { name: 'Sign out' }));
  await waitFor(() => expect(api.signOut).toHaveBeenCalledOnce());
});

it.each(['/settings', '/settings/account', '/g/game/assets'])(
  'gives a player on %s the makers’ panel with the rows a player has',
  async (path) => {
    const { menu, names } = openMenuAt(path);
    expect(names).toEqual(['Close menu', 'Games', 'Sound', 'Report a bug', 'More']);
    expect(within(menu).getByRole('link', { name: 'Games' })).toHaveAttribute('href', '/all');
    expect(within(menu).getByRole('button', { name: 'Close menu' })).toHaveFocus();
    fireEvent.click(within(menu).getByRole('button', { name: 'More' }));
    expect(shown(menu)).toEqual(['Back', 'Settings', 'Sign out']);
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

// The d-pad looks for the nearest control inside a focus scope; without one it wandered to the page behind the menu.
it('keeps controller focus inside the open menu', () => {
  const { menu } = openMenuAt('/all');
  expect(menu).toHaveAttribute('data-controller-focus-scope');
});

it('keeps Tab inside the open menu', () => {
  const rects = vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  const { menu } = openMenuAt('/all');
  const first = within(menu).getByRole('button', { name: 'Close menu' });
  const last = within(menu).getByRole('button', { name: 'Sign out' });
  last.focus();
  fireEvent.keyDown(last, { key: 'Tab' });
  expect(first).toHaveFocus();
  fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
  expect(last).toHaveFocus();
  rects.mockRestore();
});
