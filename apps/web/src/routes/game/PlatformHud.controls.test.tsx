import { profileFor } from '@gm/host';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { loadBindings, mappableActions } from './control-bindings';
import { PlatformHud } from './PlatformHud';
import { controlsManifest, frameHarness, openSettingsSection, saveContext } from './PlatformHud.test-fixture';

const actions = { move: 'stick', swap: 'button', hardDrop: 'button', look: 'stick', zoom: 'axis' } as const;
const defaults = { KeyW: 'move.up', KeyA: 'move.left', KeyD: 'move.right', Space: 'hardDrop' };

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function openControls(onResume = vi.fn()) {
  const stop = () => vi.fn(() => vi.fn());
  const frame = {
    onEvent: stop(),
    onSaveLoadError: stop(),
    onSaveWrite: stop(),
    pause: vi.fn(),
    resume: vi.fn(),
    setSettings: vi.fn(),
  };
  render(
    <MemoryRouter>
      <PlatformHud
        build="draft"
        frame={frame as never}
        gameId="game"
        paused
        saveContext={{ branch: 'main', buildId: 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ' }}
        saves={false}
        actions={actions}
        controlBindings={defaults}
        onResume={onResume}
      />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  fireEvent.click(screen.getByText('Controls'));
  return frame;
}

describe('mapping actions the game gives no key', () => {
  it('lists every key-drivable action once, with a bound stick completed', () => {
    // An axis has no keyboard form, and a stick with no keys at all is driven by something else.
    expect(mappableActions(actions, defaults)).toEqual([
      'move.up',
      'move.left',
      'move.right',
      'move.down',
      'hardDrop',
      'swap',
    ]);
  });

  it('lets the player give an unbound action a key, then change it', async () => {
    const frame = openControls();
    fireEvent.click(screen.getByRole('button', { name: 'swap: no key' }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'swap: press a key' }), { code: 'KeyJ' });
    await waitFor(() =>
      expect(frame.setSettings).toHaveBeenLastCalledWith(
        expect.objectContaining({ keyboardBindings: { ...defaults, KeyJ: 'swap' } }),
      ),
    );
    expect(loadBindings('game', defaults, actions)).toEqual({ ...defaults, KeyJ: 'swap' });
    fireEvent.click(screen.getByRole('button', { name: 'swap: KeyJ' }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'swap: press a key' }), { code: 'KeyK' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'swap: KeyK' })).toBeTruthy());
    expect(loadBindings('game', defaults, actions)).toEqual({ ...defaults, KeyK: 'swap' });
  });

  it('refuses a key another action already uses', () => {
    openControls();
    fireEvent.click(screen.getByRole('button', { name: 'move.down: no key' }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'move.down: press a key' }), { code: 'Space' });
    expect(localStorage.getItem('ogm.controls.game')).toBeNull();
    // Positive control: the same slot still takes a free key, so the refusal above was the clash, not a dead path.
    fireEvent.keyDown(screen.getByRole('button', { name: 'move.down: press a key' }), { code: 'KeyS' });
    expect(loadBindings('game', defaults, actions)).toEqual({ ...defaults, KeyS: 'move.down' });
  });

  it('cancels capture on Escape and leaves the action unbound', () => {
    openControls();
    fireEvent.click(screen.getByRole('button', { name: 'swap: no key' }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'swap: press a key' }), { code: 'Escape' });
    expect(screen.getByRole('button', { name: 'swap: no key' })).toBeTruthy();
    expect(localStorage.getItem('ogm.controls.game')).toBeNull();
  });

  it('drops stored keys that lose a default or name an action the game does not have', () => {
    for (const stored of [
      { KeyW: 'move.up', KeyA: 'move.left', KeyD: 'move.right', KeyJ: 'swap' },
      { ...defaults, KeyJ: 'fly' },
      { ...defaults, KeyJ: 'swap', KeyK: 'swap' },
    ]) {
      localStorage.setItem('ogm.controls.game', JSON.stringify(stored));
      expect(loadBindings('game', defaults, actions)).toEqual(defaults);
    }
  });
});

// Escape always opens the menu, so it must not count as the action's key and wipe the player's own.
it('keeps a key added to an action whose only default is Escape', () => {
  const bound = { Escape: 'pause', Space: 'hardDrop' };
  const stored = { ...bound, KeyP: 'pause' };
  localStorage.setItem('ogm.controls.g', JSON.stringify(stored));
  expect(loadBindings('g', bound, { pause: 'button', hardDrop: 'button' })).toEqual(stored);
});

it('lists each declared control once and shows glyphs for the current input', async () => {
  const { frame } = frameHarness();
  let input: 'touch' | 'keyboard' | 'gamepad' = 'touch';
  let changed: (() => void) | undefined;
  frame.state = () => ({ bridgeState: 'ready', dropped: 0, manifest: controlsManifest });
  Object.assign(frame, {
    controlInput: {
      getSnapshot: () => input,
      subscribe: (callback: () => void) => {
        changed = callback;
        return () => (changed = undefined);
      },
      profile: () => profileFor(''),
    },
  });
  localStorage.setItem(
    'ogm.controls.game',
    JSON.stringify({ KeyW: 'move.up', KeyF: 'attack', KeyP: 'potion', KeyE: 'talk' }),
  );
  /* The Controls page's Edit row lists the games, as the app's own query client provides. */
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <PlatformHud
          actions={controlsManifest.inputs.actions}
          build="draft"
          controlBindings={controlsManifest.controlBindings}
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
  const list = within(screen.getByRole('list', { name: 'Game controls' }));
  expect(list.getAllByRole('listitem')).toHaveLength(4);
  expect(list.getByText('Drink potion')).toBeVisible();
  expect(list.getByText('Talk')).toBeVisible();
  expect(list.getByRole('img', { name: /attack/i })).toBeVisible();

  act(() => {
    input = 'gamepad';
    changed?.();
  });
  expect(list.getByRole('img', { name: 'Bottom button' })).toBeVisible();

  act(() => {
    input = 'keyboard';
    changed?.();
  });
  expect(list.getByLabelText('KeyF')).toHaveTextContent('F');
  expect(list.queryByLabelText('Space')).not.toBeInTheDocument();
});

/* Kevin 2026-12-17: copy the GameControls board exactly (GameControls.dc.html:29-38), which supersedes the
   earlier icon modes. */
it('opens Controls as the board sheet with Back, Close and text On-screen modes', () => {
  const onResume = vi.fn();
  openControls(onResume);
  const sheet = screen.getByRole('dialog', { name: 'Controls' });
  expect(sheet).toHaveClass('ogm-glass-sheet', 'game-controls-sheet');
  /* Scrim and sheet are siblings as on the board: a blurring scrim around the sheet would be its backdrop root and
     darken it. */
  expect(sheet.parentElement).not.toHaveClass('ogm-glass-scrim');
  expect(sheet.parentElement?.querySelector(':scope > .ogm-glass-scrim')).not.toBeNull();
  expect(within(sheet).getByRole('group', { name: 'On-screen' })).toHaveTextContent('AutoShowHide');
  expect(within(sheet).getByText('Buttons')).toBeVisible();
  fireEvent.keyDown(sheet, { key: 'Escape' });
  expect(screen.getByRole('dialog', { name: 'More' })).toBeVisible();
  fireEvent.click(screen.getByText('Controls'));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Controls' })).getByRole('button', { name: 'Close' }));
  expect(onResume).toHaveBeenCalledOnce();
});

it('shares on-screen controls with the game host and keeps side controls disabled when hidden', async () => {
  const frame = openControls();
  fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
  await waitFor(() =>
    expect(frame.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ onScreenControls: 'hide' })),
  );
  expect(screen.getByRole('button', { name: 'Left' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Show' }));
  await waitFor(() =>
    expect(frame.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ onScreenControls: 'show' })),
  );
  expect(screen.getByRole('button', { name: 'Left' })).toBeEnabled();
});

it('uses settings changed in another tab without overwriting them on a binding change', async () => {
  const frame = openControls();
  localStorage.setItem(
    'ogm.settings',
    JSON.stringify({ mute: false, volume: 1, textScale: 1, reduceMotion: false, onScreenControls: 'hide' }),
  );
  fireEvent(window, new StorageEvent('storage', { key: 'ogm.settings' }));
  await waitFor(() =>
    expect(frame.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ onScreenControls: 'hide' })),
  );
  fireEvent.click(screen.getByRole('button', { name: 'swap: no key' }));
  fireEvent.keyDown(screen.getByRole('button', { name: 'swap: press a key' }), { code: 'KeyJ' });
  await waitFor(() =>
    expect(frame.setSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ onScreenControls: 'hide', keyboardBindings: { ...defaults, KeyJ: 'swap' } }),
    ),
  );
  expect(JSON.parse(localStorage.getItem('ogm.settings')!)).toMatchObject({ onScreenControls: 'hide' });
});
