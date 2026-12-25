import { useState } from 'react';
import { createPortal } from 'react-dom';
import { destroy, init } from '@noriginmedia/norigin-spatial-navigation';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SaveSlot } from '@ogm/contracts/browser';

import { GameMenuProvider, useGameMenuControls } from '../../app/GameMenu';
import type { GameFrameController } from '../../features/editor/frame';
import { PlatformHud } from './PlatformHud';
import { rawControls } from '../../features/game-menu/raw-controls.testing';

const EXTRAS = { actions: [], extras: [<button key="invite" type="button" aria-label="Invite" />] };
function Extras() {
  useGameMenuControls(EXTRAS);
  return null;
}

function fakeFrame() {
  return {
    onEvent: vi.fn(() => vi.fn()),
    onSaveLoadError: vi.fn(() => vi.fn()),
    onSaveWrite: vi.fn(() => vi.fn()),
    pause: vi.fn(),
    restoreSave: vi.fn(),
    resume: vi.fn(),
    setSettings: vi.fn(),
    state: vi.fn(() => ({ bridgeState: 'ready', dropped: 0 })),
  } as unknown as GameFrameController & { setSettings: ReturnType<typeof vi.fn> };
}

const saveContext = { branch: 'main', buildId: 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ' };
const slots = [{ slotId: 'auto', headRevision: 1, status: 'ok' }] as SaveSlot[];

function openPage(name: string) {
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  fireEvent.click(screen.getByRole('button', { name }));
}

function renderPaused(props: Partial<Parameters<typeof PlatformHud>[0]> = {}) {
  const frame = fakeFrame();
  const list = vi.fn().mockResolvedValue({ available: true, value: { slots } });
  render(
    <PlatformHud
      build="draft"
      frame={frame}
      gameId="game"
      paused
      saveContext={saveContext}
      saves
      saveApi={{ list, read: vi.fn(), write: vi.fn() }}
      onLeave={vi.fn()}
      onRestart={vi.fn()}
      onEdit={vi.fn()}
      onResume={vi.fn()}
      {...props}
    />,
  );
  return { frame, list };
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('PlatformHud pause panel', () => {
  // GameMore.dc.html. Downloads belong to the games list's cog (Kevin, 2026-12-12: "not something user does in game").
  it('lists its own pages behind More, without a download', async () => {
    renderPaused({
      build: 'published',
      manualSaveSlots: true,
      gameOptions: [{ id: 'hints', label: 'Hints', kind: 'toggle', default: true }],
    });
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    const more = screen.getByRole('dialog', { name: 'More' });
    await within(more).findByRole('button', { name: 'Saves' });
    expect(
      within(more)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label') ?? button.textContent),
    ).toEqual(['Back', 'Controls', 'Accessibility', 'Game options', 'Saves', 'Credits']);
    expect(rawControls(more)).toEqual([]);
  });

  it('preserves browser keys and button activation with spatial navigation enabled', () => {
    init({ shouldFocusDOMNode: true });
    try {
      renderPaused({ build: 'published' });
      const more = screen.getByRole('button', { name: 'More' });
      more.focus();
      expect(fireEvent.keyDown(more, { key: 'ArrowLeft', altKey: true })).toBe(true);
      expect(more).toHaveFocus();
      expect(fireEvent.keyDown(more, { key: 'Enter' })).toBe(true);

      fireEvent.click(more);
      const credits = screen.getByRole('button', { name: 'Credits' });
      credits.focus();
      expect(fireEvent.keyDown(credits, { key: 'Enter' })).toBe(true);
    } finally {
      destroy();
    }
  });

  it('keeps the pause menu reachable while resume is disabled', () => {
    renderPaused({ build: 'published', playerOnly: true, resumeDisabled: true });
    const more = screen.getByRole('button', { name: 'More' });
    expect(more).toHaveFocus();
    fireEvent.keyDown(more, { key: 'ArrowUp' });
    expect(screen.getByRole('button', { name: 'Sound' })).toHaveFocus();
  });

  it('moves focus through the pause menus', () => {
    renderPaused({ build: 'published' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Resume' }), { key: 'ArrowUp' });
    const more = screen.getByRole('button', { name: 'More' });
    expect(more).toHaveFocus();
    fireEvent.click(more);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Back' }), { key: 'ArrowUp' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Credits' }), { key: 'ArrowUp' });
    expect(screen.getByRole('button', { name: 'Accessibility' })).toHaveFocus();
  });

  it('handles arrows and Escape on the game extras portaled into More', () => {
    const frame = fakeFrame();
    function PauseWithExtras() {
      const [host, setHost] = useState<HTMLElement | null>(null);
      return (
        <>
          <Extras />
          <PlatformHud
            build="published"
            frame={frame}
            gameId="game"
            paused
            saveContext={saveContext}
            saves={false}
            onMoreHost={setHost}
            onResume={vi.fn()}
          />
          {host && createPortal(EXTRAS.extras, host)}
        </>
      );
    }
    render(
      <GameMenuProvider>
        <PauseWithExtras />
      </GameMenuProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    const panel = screen.getByRole('dialog', { name: 'More' });
    const back = within(panel).getByRole('button', { name: 'Back' });
    const invite = within(panel).getByRole('button', { name: 'Invite' });

    fireEvent.keyDown(back, { key: 'ArrowUp' });
    expect(invite).toHaveFocus();
    fireEvent.keyDown(invite, { key: 'ArrowDown' });
    expect(back).toHaveFocus();

    fireEvent.keyDown(back, { key: 'ArrowUp' });
    fireEvent.keyDown(invite, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  });

  // Ticket 2155 (approved design): a player gets the same menu; only the edit pencil needs edit access.
  it('gives players the same menu without the edit pencil', () => {
    const onLeave = vi.fn();
    renderPaused({ playerOnly: true, onLeave, bug: { file: vi.fn(), readLog: () => '' } });
    const panel = screen.getByRole('dialog', { name: 'Paused' });
    expect(
      within(panel)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label') ?? button.textContent),
    ).toEqual(['Resume', 'Leave game', 'Restart', 'Sound', 'Report a bug', 'More']);
    fireEvent.click(within(panel).getByRole('button', { name: 'Leave game' }));
    expect(onLeave).toHaveBeenCalledOnce();
  });

  // Ticket 2155: Resume, Restart and Leave are direct; everything else is a quiet circle. No sign-out, admin or studio
  // settings in play, and saves and credits wait behind More.
  it('shows only the play actions, with save slots and credits off the panel', async () => {
    const { list } = renderPaused({ bug: { file: vi.fn(), readLog: () => '' } });
    await waitFor(() => expect(list).toHaveBeenCalled());
    const panel = screen.getByRole('dialog', { name: 'Paused' });

    const names = within(panel)
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label') ?? button.textContent);
    expect(names).toEqual(['Resume', 'Leave game', 'Restart', 'Sound', 'Edit', 'Report a bug', 'More']);
    expect(within(panel).queryByRole('slider')).not.toBeInTheDocument();
    expect(within(panel).queryByRole('group', { name: 'Save slots' })).not.toBeInTheDocument();
  });

  // Ticket 2155: no settings path may strand the player.
  it('gets back to the root from every More page by Back or Escape, and Escape there resumes', () => {
    const onResume = vi.fn();
    renderPaused({ onResume });
    for (const name of ['Controls', 'Accessibility', 'Credits']) {
      openPage(name);
      expect(screen.queryByRole('button', { name: /sign out/i })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      fireEvent.keyDown(screen.getByRole('dialog', { name: 'More' }), { key: 'Escape' });
      expect(screen.getByRole('dialog', { name: 'Paused' })).toBeVisible();
    }
    expect(onResume).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Paused' }), { key: 'Escape' });
    expect(onResume).toHaveBeenCalledOnce();
  });

  it('pairs the green Resume and red exit-door Leave controls', () => {
    renderPaused();
    const resume = screen.getByRole('button', { name: 'Resume' });
    const leave = screen.getByRole('button', { name: 'Leave game' });
    expect(leave).toHaveClass('ogm-tone-danger', 'ogm-size-lg');
    expect([...resume.parentElement!.children]).toEqual([resume, leave]);
  });

  // Kevin, 2026-11-30 (#1700): the OGM pause takes a glass look, so it is the approved OGM Glass sheet, not a solid card.
  it('suppresses the programmatic focus ring until keyboard input', () => {
    renderPaused();
    const resume = screen.getByRole('button', { name: 'Resume' });
    expect(resume).toHaveFocus();
    expect(resume).toHaveAttribute('data-programmatic-focus', 'true');
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(resume).not.toHaveAttribute('data-programmatic-focus');
  });

  it('draws the pause panel as the library glass sheet, titled with the game', () => {
    renderPaused({ gameTitle: 'Goblin Cellar' });

    expect(screen.getByRole('dialog', { name: 'Paused' })).toHaveClass('ogm-glass-sheet');
    expect(screen.getByRole('heading', { name: 'Goblin Cellar' })).toBeVisible();
    // Core #2423: every control in the play menu, Sound's sliders and toggles included, is a library component.
    fireEvent.click(screen.getByRole('button', { name: 'Sound' }));
    expect(screen.getByRole('slider', { name: 'Music' })).toHaveClass('ogm-glass-slider');
    expect(rawControls(screen.getByRole('dialog', { name: 'Paused' }))).toEqual([]);
  });

  it('opens Music and Game effects in the same panel from the sound circle', () => {
    const { frame } = renderPaused();
    const sound = screen.getByRole('button', { name: 'Sound' });

    fireEvent.click(sound);
    const panel = screen.getByRole('dialog', { name: 'Paused' });
    expect(sound).toHaveAttribute('aria-expanded', 'true');
    fireEvent.change(within(panel).getByRole('slider', { name: 'Music' }), { target: { value: '20' } });
    expect(frame.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ musicVolume: 0.2 }));
    expect(within(panel).getByRole('button', { name: 'Haptics' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(sound);
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
  });

  it('mutes the game and unmutes it when a slider is raised', () => {
    const { frame } = renderPaused();
    fireEvent.click(screen.getByRole('button', { name: 'Sound' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mute' }));

    expect(frame.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ mute: true }));
    expect(screen.getByRole('slider', { name: 'Game effects' })).toHaveValue('0');

    fireEvent.change(screen.getByRole('slider', { name: 'Game effects' }), { target: { value: '40' } });
    expect(frame.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ volume: 0.4, mute: false }));
  });

  it('files a bug with the host log and goes back to the menu', async () => {
    const file = vi.fn().mockResolvedValue({});
    renderPaused({ bug: { file, readLog: () => 'game game' } });

    fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));
    const page = screen.getByRole('dialog', { name: 'Report a bug' });
    expect(within(page).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    fireEvent.change(within(page).getByRole('textbox', { name: 'Describe the issue' }), {
      target: { value: 'Frozen goblin' },
    });
    fireEvent.click(within(page).getByRole('button', { name: 'Send' }));

    await waitFor(() =>
      expect(file).toHaveBeenCalledWith('Frozen goblin', 'game game', expect.any(String), [], undefined, {
        signal: expect.any(AbortSignal),
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(screen.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  });

  it('runs Restart and Edit through the screen and leaves Restart out of room play', () => {
    const onRestart = vi.fn();
    const onEdit = vi.fn();
    renderPaused({ onRestart, onEdit });

    fireEvent.click(screen.getByRole('button', { name: 'Restart' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    expect(onRestart).toHaveBeenCalledOnce();
    expect(onEdit).toHaveBeenCalledOnce();
    cleanup();
    renderPaused({ onRestart: undefined });
    expect(screen.queryByRole('button', { name: 'Restart' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Leave game' })).toBeVisible();
  });

  // A room peer cannot switch the shared game into edit mode.
  it('disables Edit when the screen says the player may not edit', () => {
    const onEdit = vi.fn();
    renderPaused({ onEdit, editDisabled: true });

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));

    expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled();
    expect(onEdit).not.toHaveBeenCalled();
  });

  it("lends More to the game's own extras and takes it back on Back", async () => {
    const onMoreHost = vi.fn();
    const frame = fakeFrame();
    render(
      <GameMenuProvider>
        <Extras />
        <PlatformHud
          build="draft"
          frame={frame}
          gameId="game"
          paused
          saves={false}
          saveContext={saveContext}
          saveApi={{ list: vi.fn().mockResolvedValue({ available: false }), read: vi.fn(), write: vi.fn() }}
          onMoreHost={onMoreHost}
          onResume={vi.fn()}
        />
      </GameMenuProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'More' }));

    const host = onMoreHost.mock.calls.at(-1)?.[0] as HTMLElement;
    expect(host).toBeInstanceOf(HTMLElement);
    expect(screen.getByRole('dialog', { name: 'More' })).toContainElement(host);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Back' })).toHaveFocus());
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onMoreHost.mock.calls.at(-1)?.[0]).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  });
});
