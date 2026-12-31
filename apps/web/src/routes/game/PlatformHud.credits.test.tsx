import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PlatformHud } from './PlatformHud';
import { controlsManifest, frameHarness, openSettingsSection, saveContext } from './PlatformHud.test-fixture';

afterEach(cleanup);

type HudProps = Parameters<typeof PlatformHud>[0];

async function openCredits(creditsApi: HudProps['creditsApi'], props: Partial<HudProps> = {}) {
  const { frame } = frameHarness();
  render(
    <PlatformHud
      build="draft"
      frame={frame}
      gameId="game"
      paused
      saveContext={saveContext}
      saves={false}
      creditsApi={creditsApi}
      onResume={vi.fn()}
      {...props}
    />,
  );
  await openSettingsSection('Credits');
  return screen.getByRole('dialog', { name: 'Credits' });
}

const pack = {
  pack: 'tune-pack',
  title: 'Tune Pack',
  licenseSource: 'LICENSE',
  attribution: 'Tune Maker',
  source: { label: 'Tune Maker', url: 'https://example.test/tunes' },
  license: 'CC0-1.0',
  private: false,
  contributes: ['music'],
};

describe('PlatformHud credits', () => {
  // #2160: credits belong to each game, and players have no Settings, so their pause menu must still reach the roll.
  it("opens this build's credits for a player", async () => {
    const creditsApi = vi.fn().mockResolvedValue({ version: 1, packs: [pack] });
    const credits = await openCredits(creditsApi, { playerOnly: true });
    expect(await within(credits).findByRole('link', { name: 'Tune Pack' })).toHaveAttribute(
      'href',
      'https://example.test/tunes',
    );
    expect(creditsApi).toHaveBeenCalledOnce();
    fireEvent.click(within(credits).getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('dialog', { name: 'Paused' })).toBeInTheDocument();
  });

  // The people who made the game come from the running build, so they show at once and also when the packs can't load.
  it('starts with the lines the game wrote itself, whatever becomes of the packs', async () => {
    const manifest = { ...controlsManifest, credits: ['Levels by Ada Example', 'Music by Ben Example'] };
    const { frame } = frameHarness();
    vi.mocked(frame.state).mockReturnValue({ bridgeState: 'ready', manifest, dropped: 0 });
    const creditsApi = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ version: 1, packs: [pack] });
    const credits = await openCredits(creditsApi, { frame });
    expect(await within(credits).findByText('Unavailable')).toBeInTheDocument();
    expect(within(credits).getByText('Levels by Ada Example')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Credits' }));
    await screen.findByRole('link', { name: 'Tune Pack' });
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Levels by Ada ExampleMusic by Ben Example',
      'musicTune PackTune MakerCC0',
    ]);
  });

  it('loads credits again after a failure once the player comes back', async () => {
    const creditsApi = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ version: 1, packs: [] });
    await openCredits(creditsApi);
    expect(await screen.findByText('Unavailable')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Credits' }));

    await waitFor(() => expect(creditsApi).toHaveBeenCalledTimes(2));
  });

  it('shows exact-build credits from pause settings, including private packs without a download action', async () => {
    const synty = {
      pack: 'synty',
      title: 'Synty Pack',
      license: 'LicenseRef-synty-personal',
      licenseSource: 'Synty licence',
      attribution: 'none required',
      source: { label: 'Synty', url: 'https://example.test/synty' },
      private: true,
    };
    const creditsApi = vi.fn().mockResolvedValue({ version: 1, packs: [synty] });
    await openCredits(creditsApi);

    expect(await screen.findByText('Synty Pack')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Back' })).toHaveFocus());
    expect(creditsApi).toHaveBeenCalledWith('game', saveContext.buildId);
    expect(screen.queryByRole('button', { name: /download/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /download/i })).not.toBeInTheDocument();
  });

  // A game drawn all in code has nobody else to credit: the page says so instead of opening empty.
  it('says when a game has no credits', async () => {
    const credits = await openCredits(vi.fn().mockResolvedValue({ version: 1, packs: [] }));
    expect(await within(credits).findByText('No credits for this game')).toBeVisible();
  });
});
