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
