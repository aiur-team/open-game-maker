import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { advance, designUrls, mounts, ready, renderDeck } from './playable-test-fixture';

describe('playable review replay and comparison', () => {
  it('replays the same slice from the start on play again', async () => {
    await renderDeck();
    ready(0);
    await advance(8_000);

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await advance(0);

    expect(mounts[0]!.disposed).toBe(true);
    expect(mounts).toHaveLength(2);
    expect(mounts[1]!.options.params).toEqual({ scenario: 'sandbox', speed: 'slow' });
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
  });

  it('compares every option in turn, each for its own seconds, naming the one on screen', async () => {
    await renderDeck();
    ready(0);
    await advance(8_000);

    expect(screen.getByRole('button', { name: 'Compare every option' })).toHaveClass('ogm-glass-orb', 'ogm-tone-go');
    fireEvent.click(screen.getByRole('button', { name: 'Compare every option' }));
    await advance(0);
    expect(mounts.at(-1)!.options.params).toMatchObject({ speed: 'slow' });
    expect(
      within(screen.getByRole('dialog')).getByText('Slow', { selector: '.review-deck-playable-tag' }),
    ).toBeVisible();

    ready(mounts.length - 1);
    await advance(8_000);
    expect(mounts.at(-1)!.options.params).toMatchObject({ speed: 'medium' });
    expect(
      within(screen.getByRole('dialog')).getByText('Medium', { selector: '.review-deck-playable-tag' }),
    ).toBeVisible();

    ready(mounts.length - 1);
    await advance(5_000);
    await advance(0);
    // The last option plays the build of its own branch.
    expect(mounts.at(-1)!.options.params).toMatchObject({ speed: 'fast' });
    expect(designUrls.at(-1)).toContain('/branches/feel/design');

    ready(mounts.length - 1);
    await advance(4_000);
    expect(mounts.at(-1)!.pause).toHaveBeenCalledTimes(1);
    // Comparing is a look, not a verdict: the deck is still on its first card.
    expect(screen.getByRole('dialog', { name: 'Slow' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'A, thumbs up' })).toHaveAttribute('aria-pressed', 'false');
    const replay = screen.getByRole('button', { name: 'Play' });
    expect(replay).toHaveAccessibleDescription('Slow');
    fireEvent.click(replay);
    await advance(0);
    expect(mounts.at(-1)!.options.params).toMatchObject({ speed: 'slow' });
  });
});
