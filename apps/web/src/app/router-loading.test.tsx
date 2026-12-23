import { cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { route as gameRoute } from '../routes/game/route';
import { route as gameLinkRoute } from '../routes/game-link/route';
import { collectScreenRoutes } from './router';

const session = vi.hoisted(() => ({ data: undefined as unknown, isPending: true }));
const account = vi.hoisted(() => ({ isPending: true, errorUpdateCount: 0 }));
vi.mock('../lib/api/session', () => ({ useSession: () => session }));
vi.mock('../lib/api/capability', async (original) => ({
  ...(await original<typeof import('../lib/api/capability')>()),
  useCapability: () => account,
}));

const opened = <h1>Opened</h1>;

function open(entry: string) {
  const routes = collectScreenRoutes({
    '../routes/game/route.tsx': { route: { ...gameRoute, element: opened, chrome: 'bare' } },
    '../routes/game-link/route.tsx': { route: { ...gameLinkRoute, element: opened, chrome: 'bare' } },
    '../routes/new/route.tsx': { route: { path: '/new', element: opened, chrome: 'bare', auth: 'required' } },
  });
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [entry] })} />);
}

beforeEach(() => {
  Object.assign(session, { data: undefined, isPending: true });
  Object.assign(account, { isPending: true, errorUpdateCount: 0 });
});
afterEach(cleanup);

it.each(['/g/game?mode=edit', '/goblin-cellar/edit'])('shows a loader through the account check on %s', (entry) => {
  open(entry);
  expect(screen.getByRole('status')).toHaveTextContent('Loading…');
  cleanup();

  Object.assign(session, { data: { user: { id: 'u1' } }, isPending: false });
  open(entry);
  expect(screen.getByRole('status')).toHaveTextContent('Loading…');
  cleanup();

  account.isPending = false;
  open(entry);
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByRole('heading', { name: 'Opened' })).toBeVisible();
});

it('leaves the page to the account message once a check has failed', () => {
  Object.assign(session, { data: { user: { id: 'u1' } }, isPending: false });
  account.errorUpdateCount = 1;
  open('/g/game?mode=edit');
  expect(screen.queryByText('Loading…')).toBeNull();
});

it.each(['/new', '/goblin-cellar', '/goblin-cellar/play', '/g/game?mode=play'])('leaves %s as it was', (entry) => {
  open(entry);
  expect(screen.queryByText('Loading…')).toBeNull();
});
