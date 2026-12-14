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
import { downloadDeckInstaller } from '../../features/handheld-export/downloadDeckInstaller';

vi.mock('../../features/handheld-export/downloadDeckInstaller', () => ({
  DECK_INSTALLER_NAME: 'ogm-deck-install.desktop',
  downloadDeckInstaller: vi.fn(),
}));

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
  it('downloads the Steam Deck installer from More and shows the guide before resuming', async () => {
    vi.mocked(downloadDeckInstaller).mockResolvedValueOnce(6144);
    const onResume = vi.fn();
    renderPaused({ build: 'published', playerOnly: true, onResume });

    openPage('Download');
    const panel = screen.getByRole('dialog', { name: 'Play on a handheld' });
    const steamDeck = within(panel).getByRole('button', { name: 'Steam Deck' });
    expect(steamDeck).toHaveFocus();
    fireEvent.click(steamDeck);
    expect(downloadDeckInstaller).toHaveBeenCalledOnce();
    expect(await within(panel).findByText('ogm-deck-install.desktop')).toBeVisible();
    expect(within(panel).getByText('6 KB')).toBeVisible();
    expect(within(panel).getAllByRole('listitem')).toHaveLength(3);
    await waitFor(() => expect(within(panel).getByRole('button', { name: 'Done' })).toHaveFocus());
    expect(rawControls(panel)).toEqual([]);
    fireEvent.click(within(panel).getByRole('button', { name: 'Done' }));
    expect(onResume).toHaveBeenCalledOnce();

    cleanup();
    renderPaused();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.queryByRole('button', { name: 'Download' })).not.toBeInTheDocument();
  });

  it('keeps keyboard focus in Download when pressing noninteractive content', () => {
    renderPaused({ build: 'published', playerOnly: true });
    openPage('Download');
    const panel = screen.getByRole('dialog', { name: 'Play on a handheld' });
    const deck = within(panel).getByRole('button', { name: 'Steam Deck' });
    const unavailable = within(panel).getByRole('button', { name: /Android handheld/ });
    expect(unavailable).toBeDisabled();
    unavailable.focus();
    expect(deck).toHaveFocus();

    expect(fireEvent.mouseDown(panel.parentElement!)).toBe(false);
    expect(fireEvent.mouseDown(within(panel).getByRole('heading', { name: 'Play on a handheld' }))).toBe(false);
    expect(fireEvent.mouseDown(deck)).toBe(true);
    fireEvent.keyDown(deck, { key: 'ArrowLeft' });
    expect(within(panel).getByRole('button', { name: 'Close' })).toHaveFocus();
  });

  it('preserves browser keys and button activation with spatial navigation enabled', async () => {
    init({ shouldFocusDOMNode: true });
    try {
      vi.mocked(downloadDeckInstaller).mockResolvedValueOnce(768);
      renderPaused({ build: 'published' });
      const more = screen.getByRole('button', { name: 'More' });
      more.focus();
      expect(fireEvent.keyDown(more, { key: 'ArrowLeft', altKey: true })).toBe(true);
      expect(more).toHaveFocus();
      expect(fireEvent.keyDown(more, { key: 'Enter' })).toBe(true);

      fireEvent.click(more);
      const download = screen.getByRole('button', { name: 'Download' });
      download.focus();
      expect(fireEvent.keyDown(download, { key: 'Enter' })).toBe(true);
      fireEvent.click(download);
      const panel = within(screen.getByRole('dialog', { name: 'Play on a handheld' }));
      const deck = panel.getByRole('button', { name: 'Steam Deck' });
      expect(fireEvent.keyDown(deck, { key: 'Enter' })).toBe(true);
      fireEvent.click(deck);

      const guide = await panel.findByRole('region', { name: 'Installation instructions' });
      guide.focus();
      expect(fireEvent.keyDown(guide, { key: 'ArrowDown' })).toBe(true);
      const done = panel.getByRole('button', { name: 'Done' });
      done.focus();
      expect(fireEvent.keyDown(done, { key: 'Enter' })).toBe(true);
    } finally {
      destroy();
    }
  });

  it('keeps pause navigation and the Deck guide reachable while resume is disabled', async () => {
    vi.mocked(downloadDeckInstaller).mockResolvedValueOnce(768);
    renderPaused({ build: 'published', playerOnly: true, resumeDisabled: true });
    const more = screen.getByRole('button', { name: 'More' });
    expect(more).toHaveFocus();
    fireEvent.keyDown(more, { key: 'ArrowUp' });
    expect(screen.getByRole('button', { name: 'Sound' })).toHaveFocus();
    openPage('Download');
    const panel = within(screen.getByRole('dialog', { name: 'Play on a handheld' }));
    fireEvent.click(panel.getByRole('button', { name: 'Steam Deck' }));

    const guide = await panel.findByRole('region', { name: 'Installation instructions' });
    expect(guide).toHaveAttribute('tabindex', '0');
    const back = panel.getByRole('button', { name: 'Back' });
    expect(back).toHaveFocus();
    expect(fireEvent.keyDown(back, { key: 'Tab' })).toBe(true);
    guide.focus();
    expect(guide).toHaveFocus();
    expect(fireEvent.keyDown(guide, { key: 'ArrowDown' })).toBe(true);
    expect(fireEvent.keyDown(guide, { key: 'Tab' })).toBe(false);
    expect(back).toHaveFocus();
  });

  it('keeps Deck download failures retryable and backs out one step at a time', async () => {
    vi.mocked(downloadDeckInstaller).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(768);
    renderPaused({ build: 'published' });

    openPage('Download');
    const panel = screen.getByRole('dialog', { name: 'Play on a handheld' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Steam Deck' }));
    expect(await within(panel).findByRole('alert')).toHaveTextContent('Couldn’t download the installer.');
    fireEvent.click(within(panel).getByRole('button', { name: 'Steam Deck' }));
    expect(await within(panel).findByText('768 B')).toBeVisible();
    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(within(panel).getByRole('button', { name: 'Steam Deck' })).toHaveFocus();
    fireEvent.click(within(panel).getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('dialog', { name: 'More' })).toBeVisible();
  });

  it('moves focus through the pause menus and cancels a pending installer when backing out', () => {
    vi.mocked(downloadDeckInstaller).mockImplementationOnce(() => new Promise(() => undefined));
    renderPaused({ build: 'published' });

    const resume = screen.getByRole('button', { name: 'Resume' });
    fireEvent.keyDown(resume, { key: 'ArrowUp' });
    const more = screen.getByRole('button', { name: 'More' });
    expect(more).toHaveFocus();
    fireEvent.click(more);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Back' }), { key: 'ArrowUp' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Credits' }), { key: 'ArrowUp' });
    const download = screen.getByRole('button', { name: 'Download' });
    expect(download).toHaveFocus();
    fireEvent.click(download);

    const deck = screen.getByRole('button', { name: 'Steam Deck' });
    fireEvent.click(deck);
    const back = screen.getByRole('button', { name: 'Back' });
    expect(back).toHaveFocus();
    expect(deck).toBeDisabled();
    fireEvent.click(deck);
    const [signal] = vi.mocked(downloadDeckInstaller).mock.lastCall!;
    expect(signal?.aborted).toBe(false);
    fireEvent.keyDown(back, { key: 'Escape' });
    expect(signal?.aborted).toBe(true);
    expect(screen.getByRole('dialog', { name: 'More' })).toBeVisible();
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
    renderPaused({ playerOnly: true, onLeave, onFileBug: vi.fn() });
    const panel = screen.getByRole('dialog', { name: 'Paused' });
    expect(
      within(panel)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label') ?? button.textContent),
    ).toEqual(['Resume', 'Restart', 'Leave game', 'Sound', 'Report a bug', 'More']);
    fireEvent.click(within(panel).getByRole('button', { name: 'Leave game' }));
    expect(onLeave).toHaveBeenCalledOnce();
  });

  // #2160: credits belong to each game, and players have no Settings, so their pause menu must still reach the roll.
  it("opens this build's credits for a player", async () => {
    const creditsApi = vi.fn().mockResolvedValue({
      version: 1,
      packs: [
        {
          pack: 'tune-pack',
          title: 'Tune Pack',
          licenseSource: 'LICENSE',
          attribution: 'Tune Maker',
          source: { label: 'Tune Maker', url: 'https://example.test/tunes' },
          license: 'CC0-1.0',
          private: false,
          contributes: ['music'],
        },
      ],
    });
    renderPaused({ playerOnly: true, creditsApi });
    openPage('Credits');
    const credits = screen.getByRole('dialog', { name: 'Credits' });
    expect(await within(credits).findByRole('link', { name: 'Tune Pack' })).toHaveAttribute(
      'href',
      'https://example.test/tunes',
    );
    expect(creditsApi).toHaveBeenCalledOnce();
    fireEvent.click(within(credits).getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('dialog', { name: 'Paused' })).toBeInTheDocument();
  });

  // Ticket 2155: Resume, Restart and Leave are direct; everything else is a quiet circle. No sign-out, admin or studio
  // settings in play, and saves and credits wait behind More.
  it('shows only the play actions, with save slots and credits off the panel', async () => {
    const { list } = renderPaused({ onFileBug: vi.fn() });
    await waitFor(() => expect(list).toHaveBeenCalled());
    const panel = screen.getByRole('dialog', { name: 'Paused' });

    const names = within(panel)
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label') ?? button.textContent);
    expect(names).toEqual(['Resume', 'Restart', 'Leave game', 'Sound', 'Edit', 'Report a bug', 'More']);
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

  // Leave sat in the same green as Resume, so a tap meant to keep playing could end the game.
  it('styles Leave as a secondary action, never like Resume', () => {
    renderPaused();

    expect(screen.getByRole('button', { name: 'Resume' })).toHaveClass('ogm-glass-button', 'ogm-tone-go');
    expect(screen.getByRole('button', { name: 'Leave game' })).toHaveClass('ogm-glass-button', 'ogm-tone-glass');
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
    const onFileBug = vi.fn().mockResolvedValue({});
    renderPaused({ onFileBug, bugLog: () => 'game game' });

    fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }));
    const page = screen.getByRole('dialog', { name: 'Report a bug' });
    expect(within(page).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    fireEvent.change(within(page).getByRole('textbox', { name: 'Describe the issue' }), {
      target: { value: 'Frozen goblin' },
    });
    fireEvent.click(within(page).getByRole('button', { name: 'Send' }));

    await waitFor(() =>
      expect(onFileBug).toHaveBeenCalledWith('Frozen goblin', 'game game', expect.any(String), [], undefined, {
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

  it('loads credits again after a failure once the player comes back', async () => {
    const creditsApi = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ version: 1, packs: [] });
    renderPaused({ saves: false, creditsApi });
    openPage('Credits');
    expect(await screen.findByText('Unavailable')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Credits' }));

    await waitFor(() => expect(creditsApi).toHaveBeenCalledTimes(2));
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
