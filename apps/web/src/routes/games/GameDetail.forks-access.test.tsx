import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { GameDetail } from './GameDetail';
import type { GameSummary } from './types';

vi.mock('../../features/commands-inbox/CommandsInbox', () => ({ CommandsInbox: () => null }));
vi.mock('../../features/game-menu/family/useActivity', () => ({ useActivity: () => ({ rows: [] }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const game: GameSummary = {
  id: 'g1',
  title: 'Castle',
  ownerId: 'owner',
  repo: null,
  createdAt: '',
  canPlay: true,
  canManageAccess: true,
  canManageRelease: true,
};

it('restores the settings cog when returning from a game tool', () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ users: [] })),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <GameDetail game={game} onClose={vi.fn()} canManage initialCogOpen />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(screen.getByRole('button', { name: 'Castle settings' })).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('button', { name: /^Activity/ })).toBeVisible();
});

it('closes owner tools on downgrade but lets an attested player reopen Forks', () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ users: [] })),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const detail = (canManage: boolean, canViewForks: boolean) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <GameDetail game={game} onPlay={vi.fn()} onClose={vi.fn()} canManage={canManage} canViewForks={canViewForks} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(detail(true, true));
  fireEvent.click(screen.getByRole('button', { name: 'Castle settings' }));
  expect(screen.getByRole('button', { name: /^Access/ })).toBeVisible();
  view.rerender(detail(false, true));
  expect(screen.getByRole('button', { name: 'Castle settings' })).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(screen.getByRole('button', { name: 'Castle settings' }));
  expect(screen.getByRole('button', { name: /^Forks/ })).toBeVisible();
  expect(screen.queryByRole('button', { name: /^Access/ })).toBeNull();
  view.rerender(detail(false, false));
  expect(screen.queryByRole('button', { name: 'Castle settings' })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Forks/ })).toBeNull();
});

it('lets an authorized player open the existing handheld picker from the game cog', () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const detail = (allowed: boolean) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <GameDetail game={game} onPlay={vi.fn()} onClose={vi.fn()} {...(allowed ? { allowDownload: true } : {})} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(detail(false));
  expect(screen.queryByRole('button', { name: 'Castle settings' })).toBeNull();
  view.rerender(detail(true));
  fireEvent.click(screen.getByRole('button', { name: 'Castle settings' }));
  fireEvent.click(screen.getByRole('button', { name: /Download/ }));
  expect(screen.getByRole('heading', { name: 'Play on a handheld' })).toBeVisible();
  expect(screen.getByRole('button', { name: /Steam Deck/ })).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.queryByRole('heading', { name: 'Play on a handheld' })).toBeNull();
  expect(screen.getByRole('button', { name: /Download/ })).toHaveFocus();
});

it('closes the handheld picker and hides its entry when account permission is lost', () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const detail = (allowDownload: boolean) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <GameDetail game={game} onPlay={vi.fn()} onClose={vi.fn()} allowDownload={allowDownload} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(detail(true));
  fireEvent.click(screen.getByRole('button', { name: 'Castle settings' }));
  fireEvent.click(screen.getByRole('button', { name: /Download/ }));
  expect(screen.getByRole('dialog', { name: 'Play on a handheld' })).toBeVisible();
  view.rerender(detail(false));
  expect(screen.queryByRole('dialog', { name: 'Play on a handheld' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Castle settings' })).toBeNull();
});
