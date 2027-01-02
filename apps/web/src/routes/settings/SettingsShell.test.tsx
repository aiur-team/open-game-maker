import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { use } from 'react';
import { createMemoryRouter, type RouteObject, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { route as admin } from '../admin/route';
import { LastSettingsTab, SettingsShell } from './SettingsShell';
import { route as settings } from './route';
import { lastTab } from './tabs';

type Role = 'player' | 'maker' | 'admin';
const account = vi.hoisted(() => ({ data: undefined as { capability: string; platformRole: string } | undefined }));
vi.mock('../../lib/api/capability', () => ({ useCapability: () => account }));

const as = (role: Role) => {
  account.data = {
    capability: role === 'player' ? 'player' : 'creator',
    platformRole: role === 'admin' ? 'admin' : 'none',
  };
};
beforeEach(() => as('admin'));
afterEach(() => {
  cleanup();
  localStorage.clear();
});

/* The real addresses with the real shell and redirects; only the pages themselves are left out. */
const REAL = new Set(['', 'devices', 'energy']);
const bare = (children: RouteObject[] = [], keep = REAL): RouteObject[] =>
  children.map((child) =>
    keep.has(child.path!) ? child : { path: child.path, children: bare(child.children, new Set()), element: undefined },
  ) as RouteObject[];
function open(address: string) {
  const routes: RouteObject[] = [
    {
      path: '/settings',
      element: <SettingsShell />,
      children: [{ path: '', element: <LastSettingsTab /> }, ...bare(settings.children as RouteObject[]).slice(1)],
    },
    { path: admin.path, element: admin.element, children: admin.children as RouteObject[] },
    { path: '/all', element: <h1>Games</h1> },
  ];
  const router = createMemoryRouter(routes, { initialEntries: [address] });
  render(<RouterProvider router={router} />);
  return () => `${router.state.location.pathname}${router.state.location.search}${router.state.location.hash}`;
}
const tabs = () =>
  within(screen.getByRole('navigation', { name: 'Settings' }))
    .getAllByRole('link')
    .map((link) => link.textContent);

it.each<[Role, string[]]>([
  ['player', ['Account', 'Display']],
  ['maker', ['Account', 'Display', 'Agents', 'Budget']],
  ['admin', ['Account', 'Display', 'Agents', 'Budget', 'People', 'Tools']],
])('shows a %s their own tabs, always in the same order', (role, names) => {
  as(role);
  open('/settings/display');
  expect(tabs()).toEqual(names);
  expect(screen.getByRole('link', { current: 'page' })).toHaveTextContent('Display');
});

it.each<[Role, string]>([
  ['player', '/settings/agents'],
  ['player', '/settings/budget'],
  ['player', '/settings/people'],
  ['player', '/settings/tools/mail/m_1'],
  ['player', '/settings/energy'],
  ['maker', '/settings/people'],
  ['maker', '/settings/tools'],
  ['maker', '/settings/tools/import'],
  ['maker', '/admin'],
])('does not open a tab a %s has no right to, by its address %s', async (role, address) => {
  as(role);
  const at = open(address);
  await waitFor(() => expect(at()).toMatch(/^\/settings\/account/));
});

it('waits for the role before it refuses or shows anything', () => {
  account.data = undefined;
  const at = open('/settings/people');
  expect(at()).toBe('/settings/people');
  expect(screen.queryByRole('navigation')).toBeNull();
});

it('opens on Account first, then on the tab used last, unless this role no longer has it', async () => {
  let at = open('/settings');
  await waitFor(() => expect(at()).toBe('/settings/account'));
  fireEvent.click(screen.getByRole('link', { name: 'People' }));
  cleanup();
  at = open('/settings');
  await waitFor(() => expect(at()).toBe('/settings/people'));
  cleanup();
  as('maker');
  at = open('/settings');
  await waitFor(() => expect(at()).toBe('/settings/account'));
});

it('comes back to the tab that was chosen, also when its page had not shown yet', () => {
  const never = new Promise<never>(() => {});
  const Slow = () => use(never);
  const router = createMemoryRouter(
    [
      {
        path: '/settings',
        element: <SettingsShell />,
        children: [
          { path: 'display', element: <p>Display page</p> },
          { path: 'people', element: <Slow /> },
        ],
      },
    ],
    { initialEntries: ['/settings/display'] },
  );
  render(<RouterProvider router={router} />);
  fireEvent.click(screen.getByRole('link', { name: 'People' }));
  expect(screen.getByText('Display page')).toBeVisible();
  expect(lastTab('admin')).toBe('people');
});

it.each([
  ['/settings/devices', '/settings/account'],
  ['/settings/energy', '/settings/budget?for=me'],
  ['/settings/energy?from=games', '/settings/budget?from=games&for=me'],
  ['/admin', '/settings/people'],
  ['/admin/users', '/settings/people'],
  ['/admin/invites', '/settings/people'],
  ['/admin/budgets?test=1', '/settings/budget?test=1&for=everyone'],
  ['/admin/resources', '/settings/budget?for=everyone'],
  ['/admin/energy', '/settings/budget?for=everyone'],
  ['/admin/builds', '/settings/tools/builds'],
  ['/admin/builds/job%2F1', '/settings/tools/builds/job%2F1'],
  ['/admin/intake', '/settings/tools/intake'],
  ['/admin/import', '/settings/tools/import'],
  ['/admin/mail?unopened=1', '/settings/tools/mail?unopened=1'],
  ['/admin/mail/m_1?unopened=1', '/settings/tools/mail/m_1?unopened=1'],
  ['/admin/ui#cards', '/settings/tools/ui#cards'],
])('opens the old address %s at %s', async (old, now) => {
  const at = open(old);
  await waitFor(() => expect(at()).toBe(now));
});

it('goes back to the games, by its button and by a controller', async () => {
  const at = open('/settings/display');
  fireEvent.keyDown(screen.getByRole('link', { name: 'Display' }), { key: 'Escape' });
  await waitFor(() => expect(at()).toBe('/all'));
});
