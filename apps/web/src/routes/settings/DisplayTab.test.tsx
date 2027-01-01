import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { loadSettings } from '../../features/editor/hud/settings';
import { PlatformHud } from '../game/PlatformHud';
import { controlsManifest, frameHarness, openSettingsSection, saveContext } from '../game/PlatformHud.test-fixture';
import { DisplayTab } from './DisplayTab';

afterEach(() => {
  cleanup();
  localStorage.clear();
  delete document.documentElement.dataset.ogmTheme;
  vi.restoreAllMocks();
});

const open = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/settings/display']}>
        <DisplayTab />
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

it('persists on-screen control visibility and disables the side selector while hidden', () => {
  open();
  const modes = screen.getByRole('group', { name: 'On-screen controls' });
  expect(screen.getByText('Touch buttons')).toBeVisible();
  // The board draws the three choices as icons, never as words (#3210).
  expect(modes.textContent).toBe('');
  expect(modes.querySelectorAll('svg')).toHaveLength(3);
  expect(within(modes).getByRole('button', { name: 'Automatic' })).toHaveAttribute('aria-pressed', 'true');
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
    <QueryClientProvider client={new QueryClient()}>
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
      </MemoryRouter>
    </QueryClientProvider>,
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
