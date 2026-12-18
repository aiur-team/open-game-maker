import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { loadSettings } from '../../features/editor/hud/settings';
import { getRepoVisibilityDefault, setRepoVisibilityDefault } from '../../lib/api/auth';
import { PlatformHud } from '../game/PlatformHud';
import { controlsManifest, frameHarness, openSettingsSection, saveContext } from '../game/PlatformHud.test-fixture';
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
vi.mock('../../features/energy/AgentDefaults', () => ({ AgentDefaults: () => null }));
vi.mock('./SettingsActivity', () => ({ SettingsActivity: () => null }));
vi.mock('./SettingsDevices', () => ({ SettingsDevicesRow: () => null }));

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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const open = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/settings']}>
        <SettingsScreen />
      </MemoryRouter>
    </QueryClientProvider>,
  );
const textSize = () => screen.getByRole('slider', { name: 'Text size' });

it('shows mirrored button-side icons and persists the selected side for the game host', () => {
  const changed = vi.fn();
  window.addEventListener('ogm:player-settings', changed);
  open();
  const left = screen.getByRole('button', { name: 'Left' });
  const right = screen.getByRole('button', { name: 'Right' });
  expect(left.querySelector('circle')).toHaveAttribute('cx', '7.5');
  expect(right.querySelector('circle')).toHaveAttribute('cx', '16.5');
  expect(left.textContent).toBe('');
  expect(right.textContent).toBe('');
  fireEvent.change(textSize(), { target: { value: '1.4' } });
  fireEvent.click(left);
  expect(left).toHaveAttribute('aria-pressed', 'true');
  expect(right).toHaveAttribute('aria-pressed', 'false');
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
  expect(screen.getAllByRole('switch').map((toggle) => toggle.getAttribute('aria-label'))).toEqual(['Light mode']);
  expect(screen.queryByText(/music|effects|talk live|read repli(?:es|cas)|credits/i)).toBeNull();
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
  // Turning light mode back on restores the last light palette.
  fireEvent.click(toggle);
  expect(document.documentElement.dataset.ogmTheme).toBe('prism');
});

// Settings board: the account is one row that opens the Account screen, which holds Sign out.
it('opens Account from its account row and builds its rows from the UI library (core #2423)', () => {
  open();
  const row = screen.getByRole('link', { name: /Kim/ });
  expect(row).toHaveAttribute('href', '/settings/account');
  expect(row).toHaveClass('ogm-glass-row');
  expect(row).toHaveTextContent('Maker · kim@example.test');
  expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Sign-in' })).toBeNull();
  expect(screen.getByRole('group', { name: 'Touch button side' }).closest('.settings-row')).toHaveClass(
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
  expect(screen.getByRole('link', { name: /Kim/ })).toBeInTheDocument();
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

it('persists on-screen control visibility and disables the side selector while hidden', () => {
  open();
  const modes = screen.getByRole('group', { name: 'On-screen' });
  expect(within(modes).getByRole('button', { name: 'Auto' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(within(modes).getByRole('button', { name: 'Hide' }));
  expect(loadSettings()).toMatchObject({ onScreenControls: 'hide' });
  expect(screen.getByRole('button', { name: 'Left' })).toBeDisabled();
  fireEvent.click(within(modes).getByRole('button', { name: 'Show' }));
  expect(loadSettings()).toMatchObject({ onScreenControls: 'show' });
  expect(screen.getByRole('button', { name: 'Left' })).toBeEnabled();
});

it('opens the game controls below the same preferences chosen in Settings', async () => {
  const settings = open();
  fireEvent.click(screen.getByRole('button', { name: 'Show' }));
  fireEvent.click(screen.getByRole('button', { name: 'Left' }));
  settings.unmount();

  const { frame } = frameHarness();
  frame.state = () => ({ bridgeState: 'ready', dropped: 0, manifest: controlsManifest });
  render(
    <MemoryRouter initialEntries={['/g/game']}>
      <PlatformHud
        build="published"
        frame={frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves={false}
        onResume={vi.fn()}
      />
    </MemoryRouter>,
  );
  await openSettingsSection('Controls');
  const controls = screen.getByRole('list', { name: 'Game controls' });
  const modes = screen.getByRole('group', { name: 'On-screen' });
  /* GameControls artboard: the shared preferences sit above the game's list. */
  expect(modes.compareDocumentPosition(controls) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(modes).getByRole('button', { name: 'Show', pressed: true })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Left', pressed: true })).toBeVisible();
  expect(frame.setSettings).toHaveBeenLastCalledWith(
    expect.objectContaining({ onScreenControls: 'show', touchSide: 'left' }),
  );
});
