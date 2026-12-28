import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  advance,
  designUrls,
  fallSpeedCommand,
  gate,
  mounts,
  openSlowOption,
  playOption,
  ready,
  renderDeck,
} from './playable-test-fixture';

describe('playable review cards', () => {
  it('does not mount a playable option before its iPhone check passes', async () => {
    Object.assign(gate, { checked: false, words: 'Checking on iPhone' });
    await renderDeck();
    expect(screen.getByText('Checking on iPhone')).toBeVisible();
    expect(mounts).toHaveLength(0);
  });
  it('plays the first option’s scenario, pauses after its seconds and lets the creator judge and play the next', async () => {
    await renderDeck();

    expect(mounts).toHaveLength(1);
    expect(mounts[0]!.options).toMatchObject({
      gameId: 'g_1',
      buildId: 'b_live',
      mode: 'play',
      params: { scenario: 'sandbox', speed: 'slow' },
    });
    expect(designUrls).toContainEqual(expect.stringContaining('/branches/main/design'));

    // The slice counts from the moment the game is ready, not from the mount.
    await advance(10_000);
    expect(mounts[0]!.pause).not.toHaveBeenCalled();
    ready(0);
    expect(mounts[0]!.options.container.querySelector('iframe')).toHaveFocus();
    await advance(7_900);
    expect(mounts[0]!.pause).not.toHaveBeenCalled();
    await advance(100);
    expect(mounts[0]!.pause).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog')).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Play' })).toHaveClass('ogm-glass-orb', 'ogm-tone-go');

    // Choices and navigation are separate. Next opens the medium option, and Play starts its lead-in move.
    fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
    expect(screen.getByRole('button', { name: 'A, thumbs up' })).toHaveAttribute('aria-pressed', 'true');
    expect(mounts).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(mounts[0]!.disposed).toBe(true);
    expect(mounts).toHaveLength(1);
    await playOption();
    await advance(0);
    expect(mounts.at(-1)!.options.params).toEqual({ scenario: 'sandbox', speed: 'medium', lead_in: 'one-chain' });
    // The new card plays: the last card's pause and "play again" do not carry over to it.
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Compare every option' })).toBeNull();
  });

  it('shows the still of a playable option until Play replaces it with the game', async () => {
    const command = fallSpeedCommand();
    command.options[0] = {
      ...command.options[0]!,
      media: { url: 'https://media.example.test/s.png', width: 4, height: 3 },
    };
    await openSlowOption(command);
    expect(within(screen.getByRole('dialog')).getByRole('img', { name: 'Slow' })).toBeVisible();
    expect(mounts).toHaveLength(0);
    await playOption();

    expect(mounts).toHaveLength(1);
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('says the game did not load and never pauses a game that never started', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'nope' }), { status: 500 })),
    );
    await renderDeck();
    await advance(0);

    expect(mounts).toHaveLength(0);
    expect(screen.getByRole('status').textContent).toBe('The game did not load.');
  });
});
