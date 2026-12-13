import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { loadSettings } from '../../features/editor/hud/settings';
import { getRepoVisibilityDefault, setRepoVisibilityDefault } from '../../lib/api/auth';
import { SettingsScreen } from './SettingsScreen';

const account = vi.hoisted(() => ({ capability: 'creator', platformRole: 'none', name: 'Kim' }));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'kim', name: 'Kim', email: 'kim@example.test' } } }),
}));
vi.mock('../../lib/api/capability', () => ({
  useCapability: () => ({ data: account }),
  useRealAccount: () => ({ data: account }),
}));
vi.mock('./SettingsResources', () => ({ SettingsResources: () => null }));
vi.mock('./SettingsActivity', () => ({ SettingsActivity: () => null }));
vi.mock('./SettingsDevices', () => ({ SettingsDevicesRow: () => null }));
const admin = vi.hoisted(() => ({ data: null as null | { platformRole: string }, attested: false }));
vi.mock('../admin/api', () => ({ useAdminMe: () => admin }));

const fetcher = vi.fn();
beforeEach(() => {
  account.capability = 'creator';
  account.platformRole = 'none';
  fetcher.mockReset().mockImplementation(async () => Response.json({ connected: false }));
  vi.stubGlobal('fetch', fetcher);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  delete document.documentElement.dataset.ogmTheme;
  admin.data = null;
  admin.attested = false;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const open = () => {
  const client = new QueryClient();
  return render(<SettingsScreen />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/settings']}>{children}</MemoryRouter>
      </QueryClientProvider>
    ),
  });
};
const textSize = () => screen.getByRole('slider', { name: 'Text size' });

it('persists text size and button side for the game host', () => {
  const changed = vi.fn();
  window.addEventListener('ogm:player-settings', changed);
  open();
  fireEvent.change(textSize(), { target: { value: '1.4' } });
  fireEvent.click(screen.getByRole('button', { name: 'Left' }));
  expect(loadSettings()).toMatchObject({ textScale: 1.4, touchSide: 'left' });
  expect(changed).toHaveBeenCalled();
  window.removeEventListener('ogm:player-settings', changed);
});

it('preserves settings changed elsewhere when adjusting a control', () => {
  open();
  localStorage.setItem('ogm.settings', JSON.stringify({ ...loadSettings(), mute: true }));
  fireEvent.change(textSize(), { target: { value: '1.4' } });
  expect(loadSettings()).toMatchObject({ mute: true, textScale: 1.4 });
});

it('refreshes displayed controls when another tab changes settings', () => {
  open();
  localStorage.setItem('ogm.settings', JSON.stringify({ ...loadSettings(), textScale: 1.2 }));
  fireEvent(window, new StorageEvent('storage', { key: 'ogm.settings' }));
  expect(textSize()).toHaveValue('1.2');
});

// Sound belongs to the game, voice choices to the conversation, and credits to each game.
it('carries no sound, voice or credits settings', () => {
  open();
  expect(screen.getAllByRole('slider')).toHaveLength(1);
  expect(screen.getByRole('switch', { name: 'Light mode' })).toBeInTheDocument();
  expect(screen.queryByText(/music|effects|talk live|read replies|credits/i)).toBeNull();
});

it('shows the UI library only for an attested admin', () => {
  admin.data = { platformRole: 'admin' };
  const view = open();
  expect(screen.queryByRole('link', { name: 'UI library' })).toBeNull();
  admin.attested = true;
  view.rerender(<SettingsScreen />);
  expect(screen.getByRole('link', { name: 'UI library' })).toHaveAttribute('href', '/admin/ui');
});

it('switches and persists the app theme from settings', () => {
  open();
  fireEvent.click(screen.getByRole('switch', { name: 'Light mode' }));
  expect(document.documentElement.dataset.ogmTheme).toBe('light');
  expect(localStorage.getItem('ogm.theme')).toBe('light');
  fireEvent.click(screen.getByRole('button', { name: 'Prism' }));
  expect(document.documentElement.dataset.ogmTheme).toBe('prism');
  expect(localStorage.getItem('ogm.theme')).toBe('prism');
  const toggle = screen.getByRole('switch', { name: 'Light mode' });
  fireEvent.click(toggle);
  expect(document.documentElement.dataset.ogmTheme).toBe('dark');
  fireEvent.click(toggle);
  expect(document.documentElement.dataset.ogmTheme).toBe('prism');
});

it('builds its rows and Sign out from the UI library (core #2423)', () => {
  open();
  expect(screen.getByRole('button', { name: 'Sign out' })).toHaveClass('ogm-glass-row', 'ogm-glass-menu-item');
  expect(screen.getByRole('group', { name: 'Touch buttons side' }).closest('.settings-row')).toHaveClass(
    'ogm-glass-row',
  );
});

it('links to Connect GitHub without a New games setting when disconnected', async () => {
  open();
  const link = await screen.findByRole('link', { name: 'Connect GitHub' });
  expect(fetcher).toHaveBeenCalledWith(
    '/api/v1/github/connection',
    expect.objectContaining({ credentials: 'include' }),
  );
  expect(link).toHaveAttribute('href', '/connect/github?next=%2Fsettings');
  expect(link).toHaveClass('ogm-glass-row');
  expect(screen.getByRole('region', { name: 'GitHub' }).previousElementSibling).toHaveClass('settings-account');
  expect(screen.queryByRole('group', { name: 'New games' })).toBeNull();
});

it('shows the connected login and remembers the New games visibility selection', async () => {
  fetcher.mockImplementation(async () => Response.json({ connected: true, login: 'octocat' }));
  open();
  const link = await screen.findByRole('link', { name: 'Connected as @octocat' });
  expect(link).toHaveAttribute('href', '/connect/github?next=%2Fsettings');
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

it.each([
  ['player', 'none'],
  ['creator', 'qa'],
])('skips the GitHub install flow for %s accounts with the %s platform role', (capability, platformRole) => {
  Object.assign(account, { capability, platformRole });
  open();
  expect(screen.getByRole('region', { name: 'Role' })).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'GitHub' })).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});

it('keeps the connection link when the status request fails', async () => {
  fetcher.mockImplementation(async () => Response.json({}, { status: 503 }));
  await act(async () => {
    open();
  });
  expect(screen.getByRole('link', { name: 'GitHub connection' })).toHaveAttribute(
    'href',
    '/connect/github?next=%2Fsettings',
  );
  expect(screen.queryByRole('group', { name: 'New games' })).toBeNull();
});

it('keeps Private selected if browser storage is unavailable', async () => {
  fetcher.mockImplementation(async () => Response.json({ connected: true, login: 'octocat' }));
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
