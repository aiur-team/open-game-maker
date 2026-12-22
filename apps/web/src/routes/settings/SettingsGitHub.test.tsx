import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { getRepoVisibilityDefault, setRepoVisibilityDefault } from '../../lib/api/auth';
import { AccountScreen } from './AccountScreen';

// The approved hierarchy board (SettingsHierarchy.dc.html) puts GitHub last in Account's Sign-in section.
const account = vi.hoisted(() => ({ capability: 'creator', platformRole: 'none', name: 'Kim' }));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'kim', name: 'Kim', email: 'kim@example.test' }, session: { id: 's1' } } }),
}));
vi.mock('../../lib/api/capability', () => ({
  useCapability: () => ({ data: account }),
  useRealAccount: () => ({ data: account }),
}));

let github: () => Response;
const fetcher = vi.fn(async (url: string) => {
  if (url.endsWith('/github/connection')) return github();
  return Response.json([]);
});
beforeEach(() => {
  account.capability = 'creator';
  account.platformRole = 'none';
  github = () => Response.json({ connected: false });
  fetcher.mockClear();
  vi.stubGlobal('fetch', fetcher);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const open = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/settings/account']}>
        <AccountScreen />
      </MemoryRouter>
    </QueryClientProvider>,
  );

it('links to Connect GitHub from Sign-in, returning to Account, without a New games setting', async () => {
  open();
  const link = await screen.findByRole('link', { name: 'Connect GitHub' });
  expect(fetcher).toHaveBeenCalledWith(
    '/api/v1/github/connection',
    expect.objectContaining({ credentials: 'include' }),
  );
  expect(link).toHaveAttribute('href', '/connect/github?next=%2Fsettings%2Faccount');
  expect(link).toHaveTextContent('GitHubConnect');
  // A Sign-in row: joined to Email link above it so the section reads as one card.
  expect(link.parentElement).toBe(screen.getByRole('region', { name: 'Sign-in' }));
  expect(link.previousElementSibling).toHaveTextContent('Email link');
  expect(screen.queryByRole('group', { name: 'New games' })).toBeNull();
});

it('shows the connected login and remembers the New games visibility selection', async () => {
  github = () => Response.json({ connected: true, login: 'octocat' });
  open();
  expect(await screen.findByRole('link', { name: 'Connected as @octocat' })).toHaveTextContent('@octocat');
  const visibility = within(screen.getByRole('group', { name: 'New games' }));
  expect(visibility.getByRole('button', { name: 'Private', pressed: true })).toBeInTheDocument();
  fireEvent.click(visibility.getByRole('button', { name: 'Public' }));
  expect(visibility.getByRole('button', { name: 'Public', pressed: true })).toBeInTheDocument();
  expect(getRepoVisibilityDefault()).toBe('public');

  cleanup();
  open();
  expect(await screen.findByRole('button', { name: 'Public', pressed: true })).toBeInTheDocument();

  setRepoVisibilityDefault('private');
  fireEvent(window, new StorageEvent('storage'));
  expect(screen.getByRole('button', { name: 'Private', pressed: true })).toBeInTheDocument();
});

it('says that GitHub cannot be connected yet instead of leading to a dead end (#3876)', async () => {
  github = () => Response.json({ connected: false, available: false });
  open();
  expect(await screen.findByText('Connecting GitHub isn’t available yet.')).toBeVisible();
  expect(screen.queryByRole('link', { name: /GitHub/ })).toBeNull();
  expect(screen.queryByRole('group', { name: 'New games' })).toBeNull();
});

it.each([
  ['player', 'none'],
  ['creator', 'qa'],
])('skips the GitHub install flow for %s accounts with the %s platform role', (capability, platformRole) => {
  Object.assign(account, { capability, platformRole });
  open();
  expect(screen.getByRole('region', { name: 'Sign-in' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /GitHub/ })).toBeNull();
  expect(fetcher).not.toHaveBeenCalledWith('/api/v1/github/connection', expect.anything());
});

it('keeps the connection link when the status request fails', async () => {
  github = () => Response.json({}, { status: 503 });
  await act(async () => {
    open();
  });
  expect(screen.getByRole('link', { name: 'GitHub connection' })).toHaveAttribute(
    'href',
    '/connect/github?next=%2Fsettings%2Faccount',
  );
  expect(screen.queryByRole('group', { name: 'New games' })).toBeNull();
});

it('keeps Private selected if browser storage is unavailable', async () => {
  github = () => Response.json({ connected: true, login: 'octocat' });
  for (const method of ['getItem', 'setItem'] as const) {
    vi.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new DOMException('Storage access denied', 'SecurityError');
    });
  }
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Public' }));
  expect(screen.getByRole('button', { name: 'Private', pressed: true })).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('Could not save the default game visibility.');
});
