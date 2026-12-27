import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router';

import type { GameManifest, SaveData, SaveSlot } from '@ogm/contracts/browser';
import { BridgeError } from '@ogm/iframe-bridge';

import type { GameFrameController } from '../../features/editor/frame';
import { initFocus, startGamepadPoller } from '../../lib/input';
import { readAway, useAwayPause } from './away-pause';
import { dispatchGamepadEscape } from '../../lib/input/gamepad';
import { PlatformHud } from './PlatformHud';

type FrameSave = SaveData<unknown> & { reason?: string };

function frameHarness() {
  let saveWrite: ((payload: FrameSave) => void) | undefined;
  let observeSaveWrite: ((payload: FrameSave) => void) | undefined;
  let event: ((kind: 'achievement' | 'analytics' | 'checkpoint', payload: unknown) => void) | undefined;
  let saveLoadError: ((message: string) => void) | undefined;
  const frame = {
    onEvent: vi.fn((callback) => {
      event = callback;
      return vi.fn();
    }),
    onSaveLoadError: vi.fn((callback) => {
      saveLoadError = callback;
      return vi.fn();
    }),
    onSaveWrite: vi.fn((callback) => {
      saveWrite = callback;
      return vi.fn();
    }),
    observeSaveWrite: vi.fn((callback) => {
      observeSaveWrite = callback;
      return vi.fn();
    }),
    pause: vi.fn(),
    restoreSave: vi.fn(async (save) => save),
    confirmSaveRecovery: vi.fn(),
    captureSave: vi.fn(async () => ({ saveSchemaVersion: 1, data: { checkpoint: 'captured' } })),
    resume: vi.fn(),
    setSettings: vi.fn(),
  } as unknown as GameFrameController;
  return {
    event: (kind: 'achievement' | 'analytics' | 'checkpoint', payload: unknown) => event?.(kind, payload),
    frame,
    saveLoadError: (message: string) => saveLoadError?.(message),
    saveWrite: (payload: FrameSave) => {
      observeSaveWrite?.(payload);
      saveWrite?.(payload);
    },
  };
}

const saveContext = { branch: 'main', buildId: 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ' };

function HudWithAwayRecovery(props: Parameters<typeof PlatformHud>[0]) {
  const { onSaveSnapshot, onSavePersisted } = useAwayPause({
    frame: props.frame,
    gameId: props.gameId,
    buildId: props.saveContext.buildId,
    solo: true,
    menuOpen: true,
    openMenu: () => undefined,
  });
  return <PlatformHud {...props} onSaveSnapshot={onSaveSnapshot} onSavePersisted={onSavePersisted} />;
}

/** Saves and credits live in More, not on the pause panel itself. */
async function openSettingsSection(name: string) {
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  fireEvent.click(await screen.findByText(name));
}

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  sessionStorage.removeItem('ogm.away.game');
});

describe('PlatformHud', () => {
  it('shows the pauser and holds the game during the resume countdown', async () => {
    const test = frameHarness();
    const matchPause = { by: 'u1', name: 'Sam', resumeAt: Date.now() + 3000 };
    const view = render(
      <MemoryRouter>
        <PlatformHud
          build="draft"
          frame={test.frame}
          gameId="game"
          open
          paused
          room={{ status: 'connected', members: {}, matchPause }}
          saveContext={saveContext}
          saves={false}
          onResume={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText('Paused by Sam')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Resume' })).toBeDisabled();
    expect(test.frame.pause).toHaveBeenCalledOnce();
    view.unmount();
    await waitFor(() => expect(test.frame.resume).toHaveBeenCalledOnce());
  });
  /* A run starts with the options the game asked for; Play must answer only after the picked values reach the game. */
  it('shows the run-start sheet, sends picks before Play, and answers Play', async () => {
    localStorage.clear();
    const test = frameHarness();
    const close = vi.fn();
    const options: NonNullable<GameManifest['gameOptions']> = [
      { id: 'hints', label: 'Hints', kind: 'toggle', default: true },
      {
        id: 'run-style',
        label: 'Pieces',
        kind: 'choice',
        default: 'tetromino',
        choices: [
          { value: 'tetromino', label: 'Blocks' },
          { value: 'colour-pair', label: 'Blobs' },
        ],
      },
      { id: 'starting-level', label: 'Starting level', kind: 'number', default: 1, min: 1, max: 10, step: 1 },
    ];
    render(
      <MemoryRouter>
        <PlatformHud
          build="draft"
          frame={test.frame}
          gameId="game"
          paused={false}
          saveContext={saveContext}
          saves={false}
          gameOptions={options}
          runOptions={{ title: 'Endless', options: ['starting-level', 'run-style', 'missing'] }}
          onRunOptionsClose={close}
          onResume={vi.fn()}
        />
      </MemoryRouter>,
    );
    const sheet = screen.getByRole('dialog', { name: 'Endless' });
    expect(sheet).toBeVisible();
    expect(screen.queryByLabelText('Hints')).toBeNull();
    expect(screen.getByRole('button', { name: 'Lower starting level' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Blobs' }));
    fireEvent.click(screen.getByRole('button', { name: 'Higher starting level' }));
    await waitFor(() =>
      expect(test.frame.setSettings).toHaveBeenLastCalledWith(
        expect.objectContaining({ gameOptions: { 'run-style': 'colour-pair', 'starting-level': 2 } }),
      ),
    );
    expect(close).not.toHaveBeenCalled();
    const play = screen.getByRole('button', { name: 'Play' });
    expect(play).toHaveTextContent(/^$/);
    fireEvent.click(play);
    expect(close).toHaveBeenCalledWith(true);
    expect(JSON.parse(localStorage.getItem('ogm.game-options.v2.game') ?? '{}')).toMatchObject({ 'starting-level': 2 });
    localStorage.clear();
  });
  it('takes from the old store only the values off their default', () => {
    localStorage.clear();
    localStorage.setItem('ogm.game-options.game', JSON.stringify({ hints: true, 'sound-on': false }));
    const test = frameHarness();
    const options: NonNullable<GameManifest['gameOptions']> = [
      { id: 'hints', label: 'Hints', kind: 'toggle', default: true },
      { id: 'sound-on', label: 'Sound on', kind: 'toggle', default: true },
    ];
    render(
      <MemoryRouter>
        <PlatformHud
          build="draft"
          frame={test.frame}
          gameId="game"
          paused={false}
          saveContext={saveContext}
          saves={false}
          gameOptions={options}
          onResume={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(test.frame.setSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ gameOptions: { 'sound-on': false } }),
    );
    localStorage.clear();
  });
  it('confirms the values the run-start sheet showed when Play is pressed unchanged, before answering', () => {
    localStorage.clear();
    const test = frameHarness();
    const close = vi.fn(() =>
      expect(test.frame.setSettings).toHaveBeenLastCalledWith(
        expect.objectContaining({ gameOptions: { 'starting-level': 1 } }),
      ),
    );
    render(
      <MemoryRouter>
        <PlatformHud
          build="draft"
          frame={test.frame}
          gameId="game"
          paused={false}
          saveContext={saveContext}
          saves={false}
          gameOptions={[
            { id: 'hints', label: 'Hints', kind: 'toggle', default: true },
            { id: 'starting-level', label: 'Starting level', kind: 'number', default: 1, min: 1, max: 10, step: 1 },
          ]}
          runOptions={{ title: 'Endless', options: ['starting-level'] }}
          onRunOptionsClose={close}
          onResume={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(test.frame.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ gameOptions: {} }));
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(close).toHaveBeenCalledWith(true);
    expect(JSON.parse(localStorage.getItem('ogm.game-options.v2.game') ?? '{}')).toEqual({ 'starting-level': 1 });
    localStorage.clear();
  });
  /* A default the player never chose must not reach the game, or it overwrites the game's own saved pick (#4491). */
  it('sends and stores only the options the player set', async () => {
    localStorage.clear();
    const options: NonNullable<GameManifest['gameOptions']> = [
      { id: 'hints', label: 'Hints', kind: 'toggle', default: true },
      { id: 'sound-on', label: 'Sound on', kind: 'toggle', default: true },
    ];
    const hud = (frame: ReturnType<typeof frameHarness>['frame']) => (
      <MemoryRouter>
        <PlatformHud
          build="draft"
          frame={frame}
          gameId="game"
          open
          paused={false}
          saveContext={saveContext}
          saves={false}
          gameOptions={options}
          onResume={vi.fn()}
        />
      </MemoryRouter>
    );
    const test = frameHarness();
    const view = render(hud(test.frame));
    expect(test.frame.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ gameOptions: {} }));
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByText('Game options'));
    expect(screen.getByLabelText('Sound on')).toBeChecked();
    fireEvent.click(screen.getByLabelText('Hints'));
    await waitFor(() =>
      expect(test.frame.setSettings).toHaveBeenLastCalledWith(
        expect.objectContaining({ gameOptions: { hints: false } }),
      ),
    );
    expect(JSON.parse(localStorage.getItem('ogm.game-options.v2.game') ?? '{}')).toEqual({ hints: false });
    view.unmount();
    const next = frameHarness();
    render(hud(next.frame));
    expect(next.frame.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ gameOptions: { hints: false } }));
    localStorage.clear();
  });
  it('answers a run-start request naming no declared option so the game falls back', () => {
    const test = frameHarness();
    const close = vi.fn();
    render(
      <MemoryRouter>
        <PlatformHud
          build="draft"
          frame={test.frame}
          gameId="game"
          paused={false}
          saveContext={saveContext}
          saves={false}
          gameOptions={[]}
          runOptions={{ title: 'Endless', options: ['missing'] }}
          onRunOptionsClose={close}
          onResume={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(close).toHaveBeenCalledWith(false);
  });
  it('lets controller Start cancel Run Options after the Play button loses focus', () => {
    const { frame } = frameHarness();
    const close = vi.fn();
    render(
      <PlatformHud
        build="draft"
        frame={frame}
        gameId="game"
        paused={false}
        saveContext={saveContext}
        saves={false}
        gameOptions={[{ id: 'hints', label: 'Hints', kind: 'toggle', default: true }]}
        runOptions={{ title: 'Endless', options: ['hints'] }}
        onRunOptionsClose={close}
        onResume={vi.fn()}
      />,
    );
    screen.getByRole('button', { name: 'Play' }).blur();
    expect(document.activeElement).toBe(document.body);

    act(() => expect(dispatchGamepadEscape()).toBe(true));

    expect(close).toHaveBeenCalledExactlyOnceWith(false);
  });
  it('shows settings during live room play and persists game switches', async () => {
    localStorage.clear();
    const test = frameHarness();
    const options = [{ id: 'hints', label: 'Hints', kind: 'toggle' as const, default: true }];
    const view = render(
      <MemoryRouter>
        <PlatformHud
          build="draft"
          frame={test.frame}
          gameId="game"
          open
          paused={false}
          saveContext={saveContext}
          saves={false}
          gameOptions={options}
          onResume={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(test.frame.pause).not.toHaveBeenCalled();
    expect(test.frame.setSettings).toHaveBeenCalledWith(expect.objectContaining({ gameOptions: {} }));
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByText('Game options'));
    fireEvent.click(screen.getByLabelText('Hints'));
    await waitFor(() =>
      expect(test.frame.setSettings).toHaveBeenLastCalledWith(
        expect.objectContaining({ gameOptions: { hints: false } }),
      ),
    );
    view.unmount();
    const next = frameHarness();
    render(
      <MemoryRouter>
        <PlatformHud
          build="draft"
          frame={next.frame}
          gameId="game"
          paused={false}
          saveContext={saveContext}
          saves={false}
          gameOptions={options}
          onResume={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(next.frame.setSettings).toHaveBeenCalledWith(expect.objectContaining({ gameOptions: { hints: false } }));
    localStorage.clear();
  });

  it('persists game keyboard bindings and restores the declared defaults', async () => {
    localStorage.clear();
    const test = frameHarness();
    const defaults = { Space: 'jump' };
    render(
      <MemoryRouter>
        <PlatformHud
          build="draft"
          frame={test.frame}
          gameId="game"
          paused
          saveContext={saveContext}
          saves={false}
          controlBindings={defaults}
          onResume={vi.fn()}
        />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByText('Controls'));
    fireEvent.click(screen.getByRole('button', { name: 'jump: Space' }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'jump: press a key' }), { code: 'KeyJ' });
    await waitFor(() =>
      expect(test.frame.setSettings).toHaveBeenLastCalledWith(
        expect.objectContaining({ keyboardBindings: { KeyJ: 'jump' } }),
      ),
    );
    expect(JSON.parse(localStorage.getItem('ogm.controls.game')!)).toEqual({ KeyJ: 'jump' });
    fireEvent.click(screen.getByRole('button', { name: 'Reset controls' }));
    await waitFor(() =>
      expect(test.frame.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ keyboardBindings: defaults })),
    );
    expect(localStorage.getItem('ogm.controls.game')).toBeNull();
    localStorage.clear();
  });

  it('renders no separate Pause control while the game menu is closed', () => {
    const test = frameHarness();
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused={false}
        saveContext={saveContext}
        saves={false}
        onResume={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Paused' })).not.toBeInTheDocument();
  });

  it('pauses and resumes once as the game menu opens and closes', async () => {
    const test = frameHarness();
    const onResume = vi.fn();
    const view = render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused={false}
        saveContext={saveContext}
        saves={false}
        onResume={onResume}
      />,
    );

    view.rerender(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves={false}
        onResume={onResume}
      />,
    );
    expect(screen.getByRole('dialog', { name: 'Paused' })).toBeVisible();
    expect(screen.getByRole('dialog', { name: 'Paused' }).closest('[data-gm-overlay-allowed]')).not.toBeNull();
    expect(test.frame.pause).toHaveBeenCalledOnce();
    const resume = screen.getByRole('button', { name: 'Resume' });
    await waitFor(() => expect(resume).toHaveFocus());
    fireEvent.click(resume);

    await waitFor(() => expect(onResume).toHaveBeenCalledOnce());
    view.rerender(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused={false}
        saveContext={saveContext}
        saves={false}
        onResume={onResume}
      />,
    );
    await waitFor(() => expect(test.frame.resume).toHaveBeenCalledOnce());
    expect(screen.queryByRole('dialog', { name: 'Paused' })).not.toBeInTheDocument();
  });

  it('keeps a replacement game frame paused while the menu remains open', async () => {
    const first = frameHarness();
    const replacement = frameHarness();
    const view = render(
      <PlatformHud
        build="draft"
        frame={first.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves={false}
        onResume={vi.fn()}
      />,
    );

    expect(first.frame.pause).toHaveBeenCalledOnce();
    view.rerender(
      <PlatformHud
        build="draft"
        frame={replacement.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves={false}
        onResume={vi.fn()}
      />,
    );

    await waitFor(() => expect(first.frame.resume).toHaveBeenCalledOnce());
    expect(replacement.frame.pause).toHaveBeenCalledOnce();
    view.unmount();
    await waitFor(() => expect(replacement.frame.resume).toHaveBeenCalledOnce());
  });

  it('leaves through the screen-owned navigation action', () => {
    const test = frameHarness();
    const onLeave = vi.fn();
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves={false}
        onResume={vi.fn()}
        onLeave={onLeave}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Leave game' }));

    expect(onLeave).toHaveBeenCalledOnce();
  });

  it('hides save controls when the later-owned route is unavailable', async () => {
    const test = frameHarness();
    const list = vi.fn().mockResolvedValue({ available: false });
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        saveApi={{ list, read: vi.fn(), write: vi.fn() }}
        onResume={vi.fn()}
      />,
    );
    await waitFor(() => expect(list).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'More' }));

    expect(screen.queryByText('Saves')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Save slots' })).not.toBeInTheDocument();
  });

  it('keeps manual slots hidden when the game did not declare them', async () => {
    const test = frameHarness();
    const list = vi.fn().mockResolvedValue({ available: true, value: { slots: [] } });
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        saveApi={{ list, read: vi.fn(), write: vi.fn() }}
        onResume={vi.fn()}
      />,
    );
    await waitFor(() => expect(list).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.queryByText('Saves')).not.toBeInTheDocument();
  });

  it('opens Saves through More using the pause menu keyboard and controller controls', async () => {
    initFocus();
    await act(async () => {
      render(
        <PlatformHud
          build="draft"
          frame={frameHarness().frame}
          gameId="game"
          paused
          saveContext={saveContext}
          saves
          manualSaveSlots
          saveApi={{
            list: vi.fn().mockResolvedValue({ available: true, value: { slots: [] } }),
            read: vi.fn(),
            write: vi.fn(),
          }}
          onResume={vi.fn()}
        />,
      );
    });

    const resume = screen.getByRole('button', { name: 'Resume' });
    const more = screen.getByRole('button', { name: 'More' });
    more.focus();
    // A real Enter needs the browser's button activation, which jsdom only exposes as an uncancelled keydown.
    expect(fireEvent.keyDown(more, { key: 'Enter' })).toBe(true);
    resume.focus();

    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
    const originalGamepads = Object.getOwnPropertyDescriptor(navigator, 'getGamepads');
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [{ index: 0, axes: [], buttons }],
    });
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    const stop = startGamepadPoller();
    const press = (button: number) => {
      act(() => {
        buttons[button] = { pressed: true, value: 1 };
        vi.advanceTimersToNextFrame();
        buttons[button] = { pressed: false, value: 0 };
        vi.advanceTimersToNextFrame();
      });
    };

    try {
      press(13); // D-pad Down to Sound.
      press(13); // D-pad Down to More.
      expect(more).toHaveFocus();
      press(0); // A to open More.
      expect(screen.getByRole('button', { name: 'Back' })).toHaveFocus();
      press(13);
      press(13);
      press(13);
      expect(screen.getByRole('button', { name: 'Saves' })).toHaveFocus();
      press(0);
      expect(screen.getByRole('dialog', { name: 'Saves' })).toBeVisible();
    } finally {
      stop();
      vi.useRealTimers();
      if (originalGamepads) Object.defineProperty(navigator, 'getGamepads', originalGamepads);
      else Reflect.deleteProperty(navigator, 'getGamepads');
    }
  });

  it('keeps manual loads available but prevents writes after startup restore fails', async () => {
    const test = frameHarness();
    const write = vi.fn();
    const list = vi
      .fn()
      .mockResolvedValue({ available: true, value: { slots: [{ slotId: 'auto', headRevision: 1, status: 'ok' }] } });
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        manualSaveSlots
        saveWritesDisabled
        saveApi={{ list, read: vi.fn(), write }}
        onResume={vi.fn()}
      />,
    );
    await openSettingsSection('Saves');
    expect(await screen.findByRole('button', { name: 'Load Auto save' })).toBeEnabled();
    await act(async () => {
      test.saveWrite({ saveSchemaVersion: 1, data: {} });
      await Promise.resolve();
    });
    expect(write).not.toHaveBeenCalled();
  });
  it('does not offer unconfirmed manual recovery on an older game build', async () => {
    const test = frameHarness();
    const list = vi
      .fn()
      .mockResolvedValue({ available: true, value: { slots: [{ slotId: 'auto', headRevision: 1, status: 'ok' }] } });
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        manualSaveSlots
        saveWritesDisabled
        manualLoadDisabled
        saveApi={{ list, read: vi.fn(), write: vi.fn() }}
        onResume={vi.fn()}
      />,
    );
    await openSettingsSection('Saves');
    expect(await screen.findByRole('button', { name: 'Load Auto save' })).toBeDisabled();
    expect(screen.getByText('Update game to load')).toBeVisible();
  });

  // A slot the running build cannot read must not offer Load: the SDK would refuse the restore and the host used to
  // swap the game for the Try again screen.
  it('offers Load only for a slot this build reads or migrates', async () => {
    const test = frameHarness();
    const slots = [
      { slotId: 'auto', headRevision: 3, status: 'ok' },
      { slotId: '1', headRevision: 4, status: 'needs_migration' },
      { slotId: '2', headRevision: 5, status: 'unsupported_old' },
      { slotId: '3', headRevision: 6, status: 'incompatible_after_rollback' },
    ] as SaveSlot[];
    const read = vi.fn();
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        manualSaveSlots
        saveApi={{ list: vi.fn().mockResolvedValue({ available: true, value: { slots } }), read, write: vi.fn() }}
        onResume={vi.fn()}
      />,
    );
    await openSettingsSection('Saves');
    expect(await screen.findByRole('button', { name: 'Load Auto save' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Load Slot 1' })).toBeEnabled();
    expect(screen.getByText('Updates on load')).toBeVisible();

    for (const [id, status] of [
      ['2', 'Too old'],
      ['3', 'Newer version'],
    ]) {
      expect(screen.getByText(status)).toBeVisible();
      const load = screen.getByRole('button', { name: `Load Slot ${id}` });
      expect(load).toBeDisabled();
      fireEvent.click(load);
    }
    expect(read).not.toHaveBeenCalled();
  });

  it('allows older builds to load and save to numbered slots while disabling Save to Auto', async () => {
    const { frame } = frameHarness();
    const slots = [
      { slotId: 'auto', headRevision: 3, status: 'ok' },
      { slotId: '1', headRevision: 4, status: 'ok' },
    ] as SaveSlot[];
    render(
      <PlatformHud
        build="draft"
        frame={frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        manualSaveSlots
        saveApi={{
          list: vi.fn().mockResolvedValue({ available: true, value: { slots } }),
          read: vi.fn(),
          write: vi.fn(),
        }}
        onResume={vi.fn()}
      />,
    );
    await openSettingsSection('Saves');
    expect(await screen.findByRole('button', { name: 'Save to Auto save' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Load Auto save' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Save to Slot 1' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Load Slot 1' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Open Auto save' }));
    expect(screen.getByRole('button', { name: 'Save here' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Load Auto save' })).toBeEnabled();
    expect(frame.captureSave).not.toHaveBeenCalled();
  });

  it('uses the saved time and screenshot for each row and requests previews only in the selected history', async () => {
    const { frame } = frameHarness();
    const currentShot = 'data:image/webp;base64,YWJj';
    const previousShot = 'data:image/webp;base64,ZGVm';
    const savedAt = '2026-11-01T16:00:00.000Z';
    const earlier = {
      revision: 2,
      buildId: saveContext.buildId,
      releaseVersion: '13.0.0',
      savedAt,
      status: 'ok',
    } as const;
    const slots = [
      { slotId: 'auto', headRevision: 3, status: 'ok', savedAt, releaseVersion: '14.0.0', thumbnail: currentShot },
      { slotId: '1', headRevision: 4, status: 'ok', savedAt, releaseVersion: '14.0.0', earlierRevisions: [earlier] },
    ] as SaveSlot[];
    const list = vi.fn(async (_gameId: string, query?: { historyFor?: string }) => ({
      available: true as const,
      value: {
        slots:
          query?.historyFor === '1'
            ? [slots[0]!, { ...slots[1]!, earlierRevisions: [{ ...earlier, thumbnail: previousShot }] }]
            : slots,
      },
    }));
    render(
      <PlatformHud
        build="draft"
        frame={frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        manualSaveSlots
        saveSchema={1}
        saveApi={{ list, read: vi.fn(), write: vi.fn() }}
        onResume={vi.fn()}
      />,
    );

    await openSettingsSection('Saves');
    const auto = document.querySelector('[data-part="slot-auto"]')!;
    expect(auto.querySelector('.ogm-save-title time')).toHaveAttribute('datetime', savedAt);
    expect(auto.querySelector('.ogm-save-meta')).toHaveTextContent('Auto save · v14');
    expect(auto.querySelector('img')).toHaveAttribute('src', currentShot);
    expect(document.querySelector('[data-part="slot-1"] img')).toBeNull();
    expect(screen.queryByText('Slot 1')).not.toBeInTheDocument();
    expect(list).toHaveBeenCalledExactlyOnceWith('game', { schema: 1 });

    fireEvent.click(screen.getByRole('button', { name: 'Open Slot 1' }));
    expect(screen.getByRole('heading', { name: 'History' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Load revision 2' })).toBeEnabled();
    await waitFor(() =>
      expect(document.querySelector('[data-part="earlier"] img')).toHaveAttribute('src', previousShot),
    );
    expect(list).toHaveBeenLastCalledWith('game', { schema: 1, historyFor: '1' });
    expect(document.querySelector('[data-part="current"] img')).toBeNull();
    expect(screen.getByText('v13')).toBeVisible();
  });

  it('sends the running build save facts on the list request', async () => {
    const test = frameHarness();
    const list = vi.fn().mockResolvedValue({ available: true, value: { slots: [] } });
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused={false}
        saveContext={saveContext}
        saves
        saveSchema={3}
        migratesFrom={2}
        saveApi={{ list, read: vi.fn(), write: vi.fn() }}
        onResume={vi.fn()}
      />,
    );

    await waitFor(() => expect(list).toHaveBeenCalledWith('game', { schema: 3, migratesFrom: 2 }));
  });

  it('lists without facts when the build reported no save schema', async () => {
    const test = frameHarness();
    const list = vi.fn().mockResolvedValue({ available: true, value: { slots: [] } });
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused={false}
        saveContext={saveContext}
        saves
        saveApi={{ list, read: vi.fn(), write: vi.fn() }}
        onResume={vi.fn()}
      />,
    );

    await waitFor(() => expect(list).toHaveBeenCalledWith('game', undefined));
  });

  it('loads the displayed slot head into the live frame and reports bridge load errors', async () => {
    const test = frameHarness();
    const toast = vi.fn();
    const slots = [{ slotId: 'auto', headRevision: 2, status: 'ok' }] as SaveSlot[];
    const save = { saveSchemaVersion: 4, data: { room: 'crypt' } };
    const saveApi = {
      list: vi.fn().mockResolvedValue({ available: true, value: { slots } }),
      read: vi.fn().mockResolvedValue(save),
      write: vi.fn(),
    };
    const onResume = vi.fn();
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        manualSaveSlots
        saveApi={saveApi}
        toast={toast}
        onResume={onResume}
      />,
    );
    await openSettingsSection('Saves');
    fireEvent.click(await screen.findByRole('button', { name: 'Load Auto save' }));

    await waitFor(() => expect(test.frame.restoreSave).toHaveBeenCalledWith(save));
    await waitFor(() => expect(onResume).toHaveBeenCalledOnce());
    expect(saveApi.read).toHaveBeenCalledWith('game', 'auto', 2);
    expect(toast).not.toHaveBeenCalledWith('Load failed');

    test.saveLoadError('save version is not supported');
    expect(toast).toHaveBeenCalledWith('Load failed');
    test.saveLoadError('Load failed; saving is off');
    expect(toast).toHaveBeenCalledWith('Load failed; saving is off');
  });

  it('saves a fresh capture to the slot revision shown when the player clicked', async () => {
    const test = frameHarness();
    const slots = [
      {
        slotId: 'auto',
        headRevision: 4,
        savedAt: '2026-11-01T16:00:00.000Z',
        buildId: 'v14',
        status: 'ok',
      },
    ] as SaveSlot[];
    let finishAuto!: () => void;
    const write = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishAuto = resolve;
          }),
      )
      .mockResolvedValue(undefined);
    const list = vi
      .fn()
      .mockResolvedValueOnce({ available: true, value: { slots } })
      .mockResolvedValue({ available: true, value: { slots: [...slots, { slotId: '3', headRevision: 1 }] } });
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        manualSaveSlots
        saveApi={{ list, read: vi.fn(), write }}
        onResume={vi.fn()}
      />,
    );

    await openSettingsSection('Saves');
    expect(await screen.findByRole('button', { name: 'Open Auto save' })).toBeVisible();
    expect(document.querySelector('time')).toHaveAttribute('datetime', '2026-11-01T16:00:00.000Z');
    expect(screen.getByText(/v14/)).toBeVisible();
    for (const id of ['1', '2', '3']) {
      expect(screen.getByRole('button', { name: `Open Slot ${id}` })).toBeVisible();
    }
    expect(screen.getAllByText('Empty')).toHaveLength(3);
    test.saveWrite({ saveSchemaVersion: 1, data: { checkpoint: 'auto' } });
    await waitFor(() => expect(write).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: 'Save to Slot 3' }));
    finishAuto();

    await waitFor(() =>
      expect(write).toHaveBeenNthCalledWith(
        2,
        'game',
        '3',
        { saveSchemaVersion: 1, data: { checkpoint: 'captured' }, reason: 'manual' },
        undefined,
        saveContext,
      ),
    );
    expect(test.frame.captureSave).toHaveBeenCalledExactlyOnceWith();
  });

  it('keeps autosaves in Auto save while browsing a manual slot', async () => {
    const test = frameHarness();
    const write = vi.fn().mockResolvedValue(undefined);
    const list = vi.fn().mockResolvedValue({ available: true, value: { slots: [] } });
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        manualSaveSlots
        saveApi={{ list, read: vi.fn(), write }}
        onResume={vi.fn()}
      />,
    );

    await openSettingsSection('Saves');
    fireEvent.click(await screen.findByRole('button', { name: 'Open Slot 1' }));
    expect(screen.getByRole('heading', { name: 'History' })).toBeVisible();
    test.saveWrite({ saveSchemaVersion: 1, data: { checkpoint: 1 } });

    await waitFor(() =>
      expect(write).toHaveBeenCalledExactlyOnceWith('game', 'auto', expect.anything(), undefined, saveContext),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'Saves' })).toBeVisible();
  });

  it('does not overwrite a manual slot with a pause checkpoint when capture times out', async () => {
    const test = frameHarness();
    vi.mocked(test.frame.captureSave!).mockRejectedValue(new BridgeError('timeout'));
    const toast = vi.fn();
    const write = vi.fn().mockResolvedValue(undefined);
    const slot = { slotId: '1', headRevision: 3, status: 'ok' } as SaveSlot;
    const list = vi.fn().mockResolvedValue({ available: true, value: { slots: [slot] } });
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        manualSaveSlots
        saveApi={{ list, read: vi.fn(), write }}
        toast={toast}
        onResume={vi.fn()}
      />,
    );
    await openSettingsSection('Saves');
    const payload = { saveSchemaVersion: 1, data: { checkpoint: 2 } };
    test.saveWrite({ ...payload, reason: 'pause' });
    fireEvent.click(screen.getByRole('button', { name: 'Save to Slot 1' }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Save failed'));
    expect(write).toHaveBeenCalledExactlyOnceWith(
      'game',
      'auto',
      { ...payload, reason: 'pause' },
      undefined,
      saveContext,
    );
    expect(toast).not.toHaveBeenCalledWith('Saved');
  });

  it('keeps keyboard navigation in the slot detail while saving and after the write finishes', async () => {
    const test = frameHarness();
    const toast = vi.fn();
    let finishWrite!: () => void;
    const write = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishWrite = resolve;
        }),
    );
    const list = vi.fn().mockResolvedValue({ available: true, value: { slots: [] } });
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        manualSaveSlots
        saveApi={{ list, read: vi.fn(), write }}
        toast={toast}
        onResume={vi.fn()}
      />,
    );
    await openSettingsSection('Saves');
    fireEvent.click(screen.getByRole('button', { name: 'Open Slot 1' }));
    const save = screen.getByRole('button', { name: 'Save here' });
    save.focus();
    fireEvent.click(save);
    await waitFor(() => expect(write).toHaveBeenCalledOnce());
    expect(save).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Back' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.getByRole('heading', { name: 'History' })).toBeVisible();

    await act(async () => finishWrite());
    expect(toast).toHaveBeenCalledWith('Saved');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.getByRole('heading', { name: 'Saves' })).toBeVisible();
  });

  it.each([
    { name: 'restores a manual Auto capture after a reload', confirmed: true },
    { name: 'keeps newer checkpoints after a manual Auto capture', confirmed: true, laterCheckpoint: true },
    {
      name: 'protects a manual Auto capture when its write response is lost',
      confirmed: false,
    },
    {
      name: 'protects a manual Auto capture when its response and first head refresh fail',
      confirmed: false,
      failRefresh: true,
    },
  ])('$name', async ({ confirmed, laterCheckpoint, failRefresh }) => {
    const test = frameHarness();
    const toast = vi.fn();
    const captured = { saveSchemaVersion: 1, data: { checkpoint: 'captured' } };
    const previous = { saveSchemaVersion: 1, data: { checkpoint: 'previous' }, reason: 'checkpoint' };
    const later = { saveSchemaVersion: 1, data: { checkpoint: 'later' }, reason: 'checkpoint' };
    let finishCapture!: (save: SaveData<unknown>) => void;
    vi.mocked(test.frame.captureSave!).mockImplementation(
      () =>
        new Promise<SaveData<unknown>>((resolve) => {
          finishCapture = resolve;
        }),
    );
    let autoHead = 1;
    let refreshFailed = false;
    const list = vi.fn(async () => {
      if (failRefresh && autoHead === 2 && !refreshFailed) {
        refreshFailed = true;
        throw new Error('Request timed out');
      }
      return {
        available: true as const,
        value: { slots: [{ slotId: 'auto', headRevision: autoHead, status: 'ok' } as SaveSlot] },
      };
    });
    let finishWrite!: () => void;
    const write = vi
      .fn()
      .mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => {
          finishWrite = resolve;
        });
        autoHead += 1;
        if (!confirmed) throw new Error('Request timed out');
      })
      .mockImplementation(async (_gameId, _slotId, _payload, headRevision) => {
        if (headRevision !== autoHead) throw new Error('Stale revision');
        autoHead += 1;
      });
    render(
      <HudWithAwayRecovery
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        manualSaveSlots
        manualAutoSave
        saveApi={{ list, read: vi.fn(), write }}
        toast={toast}
        onResume={vi.fn()}
      />,
    );
    await openSettingsSection('Saves');
    fireEvent.click(screen.getByRole('button', { name: 'Save to Auto save' }));
    await waitFor(() => expect(test.frame.captureSave).toHaveBeenCalledExactlyOnceWith({ forAutoSave: true }));

    test.saveWrite(previous);
    if (failRefresh) test.saveWrite({ ...previous, data: { checkpoint: 'also previous' } });
    await act(async () => finishCapture(captured));
    act(() => window.dispatchEvent(new Event('pagehide')));
    expect(readAway('game', saveContext.buildId)?.save).toEqual(captured);
    if (laterCheckpoint) test.saveWrite(later);
    await act(async () => finishWrite());

    expect(write).toHaveBeenNthCalledWith(1, 'game', 'auto', { ...captured, reason: 'manual' }, 1, saveContext);
    if (laterCheckpoint || failRefresh) {
      expect(write).toHaveBeenCalledTimes(2);
      expect(write).toHaveBeenLastCalledWith(
        'game',
        'auto',
        laterCheckpoint ? later : previous,
        laterCheckpoint ? 2 : 1,
        saveContext,
      );
    } else {
      expect(write).toHaveBeenCalledOnce();
    }
    expect(toast).toHaveBeenCalledWith(confirmed ? 'Saved' : 'Save failed');
    act(() => window.dispatchEvent(new Event('pagehide')));
    expect(readAway('game', saveContext.buildId)?.save).toEqual(
      laterCheckpoint ? { saveSchemaVersion: later.saveSchemaVersion, data: later.data } : captured,
    );
  });

  it('returns to More if a refresh finds that the saves API is unavailable', async () => {
    const test = frameHarness();
    const toast = vi.fn();
    const write = vi.fn().mockResolvedValue(undefined);
    const list = vi
      .fn()
      .mockResolvedValueOnce({ available: true, value: { slots: [] } })
      .mockResolvedValue({ available: false });
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        manualSaveSlots
        saveApi={{ list, read: vi.fn(), write }}
        toast={toast}
        onResume={vi.fn()}
      />,
    );
    await openSettingsSection('Saves');
    fireEvent.click(screen.getByRole('button', { name: 'Save to Slot 1' }));
    expect(await screen.findByRole('heading', { name: 'More' })).toBeVisible();
    expect(screen.queryByText('Saves')).not.toBeInTheDocument();
    expect(toast).toHaveBeenCalledWith('Saves unavailable');
  });

  it('loads a specific earlier revision and persists the confirmed restore before resuming', async () => {
    const test = frameHarness();
    const old = { saveSchemaVersion: 1, data: { checkpoint: 'old' } };
    const source = { saveSchemaVersion: 1, data: { checkpoint: 'loaded' } };
    const loaded = { ...source, saveSchemaVersion: 2 };
    let finishOld!: () => void;
    const write = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishOld = resolve;
          }),
      )
      .mockResolvedValue(undefined);
    const slots = [
      { slotId: 'auto', headRevision: 1, status: 'ok' },
      {
        slotId: '1',
        headRevision: 3,
        status: 'ok',
        earlierRevisions: [
          { revision: 2, buildId: 'v13', savedAt: '2026-11-01T16:00:00.000Z', status: 'needs_migration' },
        ],
      },
    ] as SaveSlot[];
    let finishList!: (result: { available: true; value: { slots: SaveSlot[] } }) => void;
    const list = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishList = resolve;
          }),
      )
      .mockResolvedValue({ available: true, value: { slots } });
    const read = vi.fn().mockResolvedValue(source);
    const onResume = vi.fn();
    const setCloseLocked = vi.fn();
    let finishConfirmation!: () => void;
    const confirmRead = vi.fn(() => new Promise<void>((resolve) => (finishConfirmation = resolve)));
    let finishRestore!: (save: typeof loaded) => void;
    vi.mocked(test.frame.restoreSave).mockImplementation(
      () =>
        new Promise((resolve) => {
          finishRestore = resolve;
        }),
    );
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        manualSaveSlots
        setCloseLocked={setCloseLocked}
        saveApi={{ list, read, write, confirmRead }}
        onResume={onResume}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(test.frame.onSaveWrite).not.toHaveBeenCalled();
    await act(async () => finishList({ available: true, value: { slots } }));
    fireEvent.click(await screen.findByText('Saves'));
    await waitFor(() => expect(test.frame.onSaveWrite).toHaveBeenCalledOnce());
    test.saveWrite(old);
    await waitFor(() => expect(write).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: 'Open Slot 1' }));
    expect(screen.getByText(/revision 2/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /load.*revision 2/i }));
    expect(setCloseLocked).toHaveBeenCalledWith(true);
    expect(screen.getByRole('button', { name: 'Save here' })).toBeDisabled();
    expect(read).not.toHaveBeenCalled();
    finishOld();
    await waitFor(() => expect(test.frame.restoreSave).toHaveBeenCalledWith(source));
    expect(read).toHaveBeenCalledWith('game', '1', 2);
    fireEvent.click(screen.getByRole('button', { name: 'Save here' }));
    test.saveWrite(loaded);
    finishRestore(loaded);
    await waitFor(() => expect(confirmRead).toHaveBeenCalledOnce());
    test.saveWrite(loaded);
    expect(write).toHaveBeenCalledOnce();
    await act(async () => finishConfirmation());
    await waitFor(() => expect(onResume).toHaveBeenCalledOnce());
    expect(setCloseLocked).toHaveBeenLastCalledWith(false);
    expect(write.mock.calls.at(-1)?.[2]).toEqual({ ...loaded, reason: 'migration' });
    expect(write.mock.calls.map((call) => call[1])).toEqual(['auto', 'auto']);
    expect(test.frame.captureSave).not.toHaveBeenCalled();
  });

  it('keeps recovery protected when saving the restored state fails', async () => {
    const test = frameHarness();
    const slot = { slotId: 'auto', headRevision: 1, status: 'ok' } as SaveSlot;
    const onResume = vi.fn();
    const toast = vi.fn();
    const save = { saveSchemaVersion: 1, data: { checkpoint: 1 } };
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        manualSaveSlots
        saveWritesDisabled
        saveApi={{
          list: vi.fn().mockResolvedValue({ available: true, value: { slots: [slot] } }),
          read: vi.fn().mockResolvedValue(save),
          write: vi.fn().mockRejectedValue(new Error('offline')),
        }}
        onResume={onResume}
        toast={toast}
      />,
    );
    await openSettingsSection('Saves');
    fireEvent.click(await screen.findByRole('button', { name: 'Load Auto save' }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Game restored, but Auto save could not be confirmed'));
    expect(test.frame.confirmSaveRecovery).not.toHaveBeenCalled();
    expect(onResume).not.toHaveBeenCalled();
  });

  it('preserves the raw revision when migrating an earlier Auto save', async () => {
    const test = frameHarness();
    const oldSave = { saveSchemaVersion: 1, data: {} };
    const restored = { ...oldSave, saveSchemaVersion: 2 };
    vi.mocked(test.frame.restoreSave).mockResolvedValue(restored);
    const auto = {
      slotId: 'auto',
      headRevision: 5,
      status: 'ok',
      earlierRevisions: [
        { revision: 1, buildId: saveContext.buildId, savedAt: '2026-11-01T16:00:00.000Z', status: 'needs_migration' },
      ],
    };
    const list = vi.fn().mockResolvedValue({ available: true, value: { slots: [auto] } });
    const write = vi.fn().mockResolvedValue(undefined);
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        manualSaveSlots
        saveApi={{ list, read: vi.fn().mockResolvedValue(oldSave), write }}
        onResume={vi.fn()}
      />,
    );
    await openSettingsSection('Saves');
    fireEvent.click(screen.getByRole('button', { name: 'Open Auto save' }));
    fireEvent.click(screen.getByRole('button', { name: 'Load revision 1' }));

    await waitFor(() =>
      expect(write).toHaveBeenCalledExactlyOnceWith('game', 'auto', { ...restored, reason: 'migration' }, 5, {
        ...saveContext,
        migratedFromRevision: 1,
      }),
    );
  });

  it('keeps an autosave received while the selected revision is being read if Load fails', async () => {
    const test = frameHarness();
    const slot = { slotId: '1', headRevision: 4, status: 'ok' } as SaveSlot;
    const toast = vi.fn();
    const write = vi.fn().mockResolvedValue(undefined);
    let failRead!: (error: Error) => void;
    const read = vi.fn(
      () =>
        new Promise<SaveData<unknown>>((_, reject) => {
          failRead = reject;
        }),
    );
    const list = vi.fn().mockResolvedValue({ available: true, value: { slots: [slot] } });
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        manualSaveSlots
        saveApi={{ list, read, write }}
        toast={toast}
        onResume={vi.fn()}
      />,
    );
    await openSettingsSection('Saves');
    fireEvent.click(screen.getByRole('button', { name: 'Load Slot 1' }));
    await waitFor(() => expect(read).toHaveBeenCalledWith('game', '1', 4));

    const save = { saveSchemaVersion: 1, data: { checkpoint: 'current' }, reason: 'pause' };
    test.saveWrite(save);
    await act(async () => failRead(new Error('save revision not found')));

    expect(toast).toHaveBeenCalledWith('Load failed');
    expect(test.frame.restoreSave).not.toHaveBeenCalled();
    expect(write).toHaveBeenCalledExactlyOnceWith('game', 'auto', save, undefined, saveContext);
  });

  it('does not overwrite a confirmed restore with an old autosave when the Auto write response is lost', async () => {
    const test = frameHarness();
    const toast = vi.fn();
    const onResume = vi.fn();
    const restored = { saveSchemaVersion: 1, data: { checkpoint: 'selected' } };
    let finishRead!: (save: SaveData<unknown>) => void;
    const read = vi.fn(
      () =>
        new Promise<SaveData<unknown>>((resolve) => {
          finishRead = resolve;
        }),
    );
    let autoHead = 1;
    const list = vi.fn(async () => ({
      available: true as const,
      value: {
        slots: [
          { slotId: 'auto', headRevision: autoHead, status: 'ok' },
          { slotId: '1', headRevision: 4, status: 'ok' },
        ] as SaveSlot[],
      },
    }));
    const write = vi
      .fn()
      .mockImplementationOnce(async () => {
        autoHead += 1;
        throw new Error('Request timed out');
      })
      .mockResolvedValue(undefined);
    render(
      <HudWithAwayRecovery
        build="draft"
        frame={test.frame}
        gameId="game"
        paused
        saveContext={saveContext}
        saves
        manualSaveSlots
        saveApi={{ list, read, write }}
        toast={toast}
        onResume={onResume}
      />,
    );
    await openSettingsSection('Saves');
    fireEvent.click(screen.getByRole('button', { name: 'Load Slot 1' }));
    await waitFor(() => expect(read).toHaveBeenCalledWith('game', '1', 4));

    test.saveWrite({ saveSchemaVersion: 1, data: { checkpoint: 'previous' }, reason: 'pause' });
    await act(async () => finishRead(restored));

    expect(write).toHaveBeenCalledExactlyOnceWith('game', 'auto', restored, 1, saveContext);
    expect(toast).toHaveBeenCalledWith('Game restored, but Auto save could not be confirmed');
    expect(onResume).not.toHaveBeenCalled();
    act(() => window.dispatchEvent(new Event('pagehide')));
    expect(readAway('game', saveContext.buildId)?.save).toEqual(restored);
  });

  it('refreshes the slot revision before a second save write', async () => {
    const test = frameHarness();
    const write = vi.fn().mockResolvedValue(undefined);
    const list = vi
      .fn()
      .mockResolvedValueOnce({ available: true, value: { slots: [{ slotId: 'auto', headRevision: 4 }] } })
      .mockResolvedValueOnce({ available: true, value: { slots: [{ slotId: 'auto', headRevision: 5 }] } })
      .mockResolvedValueOnce({ available: true, value: { slots: [{ slotId: 'auto', headRevision: 6 }] } });
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused={false}
        saveContext={saveContext}
        saves
        saveApi={{ list, read: vi.fn(), write }}
        onResume={vi.fn()}
      />,
    );
    await waitFor(() => expect(list).toHaveBeenCalledOnce());
    await waitFor(() => expect(test.frame.onSaveWrite).toHaveBeenCalledTimes(1));

    test.saveWrite({ saveSchemaVersion: 1, data: { checkpoint: 1 } });
    await waitFor(() => expect(write).toHaveBeenNthCalledWith(1, 'game', 'auto', expect.anything(), 4, saveContext));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    test.saveWrite({ saveSchemaVersion: 1, data: { checkpoint: 2 } });

    await waitFor(() => expect(write).toHaveBeenNthCalledWith(2, 'game', 'auto', expect.anything(), 5, saveContext));
  });

  it('rereads slot heads after a failed write so a save that landed does not wedge later saves', async () => {
    const test = frameHarness();
    const toast = vi.fn();
    const write = vi.fn().mockRejectedValueOnce(new TypeError('connection reset')).mockResolvedValue(undefined);
    const list = vi
      .fn()
      .mockResolvedValueOnce({ available: true, value: { slots: [{ slotId: 'auto', headRevision: 4 }] } })
      .mockResolvedValue({ available: true, value: { slots: [{ slotId: 'auto', headRevision: 5 }] } });
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused={false}
        saveContext={saveContext}
        saves
        saveApi={{ list, read: vi.fn(), write }}
        toast={toast}
        onResume={vi.fn()}
      />,
    );
    await waitFor(() => expect(list).toHaveBeenCalledOnce());
    await waitFor(() => expect(test.frame.onSaveWrite).toHaveBeenCalledTimes(1));

    test.saveWrite({ saveSchemaVersion: 1, data: { checkpoint: 1 } });
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Save failed'));
    test.saveWrite({ saveSchemaVersion: 1, data: { checkpoint: 2 } });

    await waitFor(() => expect(write).toHaveBeenNthCalledWith(2, 'game', 'auto', expect.anything(), 5, saveContext));
  });

  it('forwards safe settings and emits draft-only achievement copy', () => {
    const test = frameHarness();
    const toast = vi.fn();
    render(
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused={false}
        saveContext={saveContext}
        saves={false}
        toast={toast}
        onResume={vi.fn()}
      />,
    );

    expect(test.frame.setSettings).toHaveBeenCalledWith({
      mute: false,
      volume: 1,
      musicVolume: 1,
      haptics: true,
      textScale: 1,
      reduceMotion: expect.any(Boolean),
      reduceFlash: false,
      shakeStrength: 1,
      effectIntensity: 1,
    });
    test.event('achievement', { title: 'Opened the crypt' });
    expect(toast).toHaveBeenCalledWith('Opened the crypt (test)');
  });
});
