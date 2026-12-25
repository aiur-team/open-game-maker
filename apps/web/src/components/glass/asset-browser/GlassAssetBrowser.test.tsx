import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { GlassButton } from '../Glass';
import { GlassDialog } from '../GlassDialog';
import { emptyBrowser, reviewOf } from './browser.testing';
import { GlassAssetBrowser } from './GlassAssetBrowser';
import type { AssetBrowserItem } from './types';

describe('shared Glass asset browser', () => {
  it('uses a single protected responsive image, and restores the stock scene only on load failure', () => {
    const open = vi.fn();
    const category = {
      id: 'visual',
      label: 'Visual',
      count: 9,
      varied: true,
      images: [{ src: '/sample.png' }, { src: '/another-sample.png' }],
      thumb: { src: '/signed-scene.png' },
      onClick: open,
    };
    const browser = (
      media: Partial<typeof category> & { thumbnailPending?: boolean; thumbnail?: { src: string; src2x: string } },
    ) => <GlassAssetBrowser {...emptyBrowser} categories={[{ ...category, ...media }]} />;
    const { rerender } = render(browser({ thumbnailPending: true }));
    const tile = screen.getByRole('button', { name: 'Visual, 9 assets' });
    expect(tile.querySelector('img')).toBeNull();
    fireEvent.click(tile);
    expect(open).toHaveBeenCalledOnce();
    rerender(
      browser({
        varied: false,
        thumbnail: { src: '/generated-256.webp', src2x: '/generated-512.webp' },
      }),
    );
    expect(tile.querySelectorAll('img')).toHaveLength(1);
    expect(tile.querySelector('img')).toHaveAttribute('src', '/generated-256.webp');
    expect(tile.querySelector('img')).toHaveAttribute('srcset', '/generated-256.webp 1x, /generated-512.webp 2x');
    const protectedImage = tile.querySelector('img')!;
    fireEvent.error(protectedImage);
    expect(protectedImage).not.toHaveAttribute('srcset');
    expect(tile.querySelector('img')).toHaveAttribute('src', '/signed-scene.png');
  });
  it('renders the scene thumbnail before the four-piece fallback and opens a category', () => {
    const open = vi.fn();
    const images = Array.from({ length: 4 }, (_, index) => ({ src: `/sprite-${index}.png` }));
    const { rerender } = render(
      <GlassAssetBrowser
        {...emptyBrowser}
        categories={[{ id: 'visual', label: 'Visual', count: 6, images, onClick: open }]}
      />,
    );
    const category = screen.getByRole('button', { name: 'Visual, 6 assets' });
    expect(category.querySelectorAll('img')).toHaveLength(4);
    fireEvent.click(category);
    expect(open).toHaveBeenCalledOnce();
    rerender(
      <GlassAssetBrowser
        {...emptyBrowser}
        categories={[{ id: 'visual', label: 'Visual', count: 6, images, thumb: { src: '/scene.png' }, onClick: open }]}
      />,
    );
    expect(category.querySelectorAll('img')).toHaveLength(1);
    expect(category.querySelector('img')).toHaveAttribute('src', '/scene.png');
    rerender(
      <GlassAssetBrowser
        {...emptyBrowser}
        categories={[
          { id: 'visual', label: 'Visual', count: 6, images: [images[0]!, ...images], varied: true, onClick: open },
        ]}
      />,
    );
    expect(Array.from(category.querySelectorAll('img'), (image) => image.getAttribute('src'))).toEqual(
      images.map(({ src }) => src),
    );
  });

  it('shows the three game states, and one check that finishes the selection', () => {
    const knight: AssetBrowserItem = { id: 'knight', name: 'Knight', state: 'allowed', license: 'In-game' };
    const rogue: AssetBrowserItem = { id: 'rogue', name: 'Rogue', state: 'unallowed' };
    const scopeChanged = vi.fn();
    const vote = vi.fn();
    const onDone = vi.fn();
    function Browser() {
      const [selected, setSelected] = useState<readonly AssetBrowserItem[]>([]);
      return (
        <GlassAssetBrowser
          {...emptyBrowser}
          startInBulk
          game={{ name: 'Dusk Helm' }}
          onScopeChange={scopeChanged}
          groups={[{ id: 'pack', items: [knight, rogue] }]}
          selected={selected}
          onToggle={(item) => setSelected([item])}
          onClear={() => setSelected([])}
          selectionVote={{ canAllow: true, onVote: vote }}
          done={{ label: 'Attach to chat', onDone }}
        />
      );
    }
    render(<Browser />);
    expect(screen.getByRole('button', { name: 'Allowed', pressed: true })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'All assets' }));
    expect(scopeChanged).toHaveBeenCalledWith('all');
    expect(screen.queryByText('In-game')).not.toBeInTheDocument();
    const select = screen.getByRole('checkbox', { name: 'Select Knight' });
    expect(select).toHaveAttribute('data-vote', 'want');
    const waiting = screen.getByRole('button', { name: 'Review Rogue' });
    expect(waiting).toHaveAttribute('data-asset-state', 'unallowed');
    expect(waiting).toHaveTextContent('Not yet allowed');
    fireEvent.click(select);
    expect(select).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Thumbs down on the selection' }));
    fireEvent.click(screen.getByRole('button', { name: 'Attach to chat' }));
    expect(vote).toHaveBeenCalledWith('avoid');
    expect(onDone).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Clear the selection' }));
    expect(select).toHaveAttribute('aria-checked', 'false');
  });

  // Kevin 2026-12-21 (#3366): "if user clicks the card itself, it opens the modal with thumb and notes."
  it('opens a disliked asset in the same window as any other, which keeps the focus', () => {
    const wizard: AssetBrowserItem = { id: 'wizard', name: 'Wizard', state: 'disliked', note: 'Skip this Wizard' };
    const onApply = vi.fn();
    const onToggle = vi.fn();
    const closeOuter = vi.fn();
    render(
      <GlassDialog title="Add assets" onClose={closeOuter}>
        <GlassAssetBrowser
          {...emptyBrowser}
          surface="drawer"
          groups={[{ id: 'pack', items: [wizard] }]}
          itemReview={(item) => ({ ...reviewOf(item), onApply })}
          onToggle={onToggle}
        />
      </GlassDialog>,
    );
    const card = screen.getByRole('button', { name: 'Review Wizard, thumbs down, has a note' });
    fireEvent.click(card);
    const review = screen.getByRole('dialog', { name: 'Wizard' });
    expect(within(review).getByRole('textbox', { name: 'Note' })).toHaveValue('Skip this Wizard');
    expect(within(review).getByRole('button', { name: 'Thumbs down' })).toHaveAttribute('aria-pressed', 'true');
    expect(review).toContainElement(document.activeElement as HTMLElement);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(closeOuter).not.toHaveBeenCalled();
    expect(review).not.toBeInTheDocument();

    fireEvent.click(card);
    fireEvent.click(screen.getByRole('button', { name: 'Thumbs up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onApply).toHaveBeenCalledWith('want', undefined);
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('takes a note only with a thumbs-down where the game keeps no other notes', () => {
    const knight: AssetBrowserItem = { id: 'knight', name: 'Knight' };
    const onApply = vi.fn();
    render(
      <GlassAssetBrowser
        {...emptyBrowser}
        groups={[{ id: 'pack', items: [knight] }]}
        itemReview={(item) => ({ ...reviewOf(item), noteOnDislike: true, onApply })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Review Knight' }));
    const note = screen.getByRole('textbox', { name: 'Note' });
    expect(note).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Thumbs down' }));
    expect(note).toBeEnabled();
    fireEvent.change(note, { target: { value: 'Too shiny' } });
    fireEvent.click(screen.getByRole('button', { name: 'Thumbs up' }));
    expect(note).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onApply).toHaveBeenCalledWith('want', undefined);
  });

  it('shows what moves in place of the picture', () => {
    const hero: AssetBrowserItem = { id: 'hero', name: 'Hero', image: '/hero.png' };
    render(
      <GlassAssetBrowser
        {...emptyBrowser}
        groups={[{ id: 'pack', items: [hero] }]}
        itemReview={(item) => ({ ...reviewOf(item), previews: [{ id: 'hero' }], media: <p>Hero swings</p> })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Review Hero' }));
    const review = screen.getByRole('dialog', { name: 'Hero' });
    expect(within(review).getByText('Hero swings')).toBeVisible();
    expect(review.querySelector('.asset-browser-review-previews')).toBeNull();
  });

  it('gives the bar to the selection, and back to the totals once it is cleared', () => {
    const items = ['Dawn', 'Day', 'Dusk', 'Night', 'Sunrise'].map((name) => ({ id: name, name }));
    const onSend = vi.fn();
    function Browser() {
      const [selection, setSelection] = useState(items);
      return (
        <GlassAssetBrowser
          {...emptyBrowser}
          selected={selection}
          reviewTotals={{ up: 1, down: 2, notes: 1 }}
          reviewQueue={{ count: 3, destination: 'the agent', onSend }}
          onClear={() => setSelection([])}
        />
      );
    }
    render(<Browser />);
    const selection = screen.getByRole('group', { name: 'Asset selection' });
    expect(selection).toHaveTextContent('5 selected');
    expect(selection.querySelectorAll('.asset-browser-selection-stack > span')).toHaveLength(4);
    expect(screen.queryByRole('status', { name: /thumbs up/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send 3 reviews to the agent' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear the selection' }));
    expect(screen.getByRole('status', { name: '1 thumbs up, 2 thumbs down, 1 note' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Send 3 reviews to the agent' }));
    expect(onSend).toHaveBeenCalledOnce();
  });

  it('shows album art and replaces the baseline with waveform metadata from intake', async () => {
    const load = vi.fn().mockResolvedValue({ peaks: [0.2, 0.7, 0.5] });
    const track: AssetBrowserItem = {
      id: 'rain',
      name: 'Rain',
      pack: 'Nature',
      image: '/album.png',
      audio: { src: '/rain.wav', duration: 65, waveformUrl: '/rain-peaks.json' },
    };
    const { container } = render(
      <GlassAssetBrowser {...emptyBrowser} startInBulk tracks={[track]} loadWaveform={load} />,
    );
    expect(screen.getByRole('button', { name: 'Play Rain' }).querySelector('img')).toHaveAttribute('src', '/album.png');
    expect(screen.getByText('1:05')).toBeVisible();
    expect(screen.getByRole('checkbox', { name: 'Select Rain' })).toHaveAccessibleDescription('1:05');
    expect(container.querySelector('.catalogue-waveform-base')).toHaveAttribute('d', 'M0 25H100');
    await waitFor(() =>
      expect(container.querySelector('.catalogue-waveform-base')).not.toHaveAttribute('d', 'M0 25H100'),
    );
    expect(load).toHaveBeenCalledWith('/rain-peaks.json', expect.anything());
  });

  it('handles Enter on the shared browser pagination button', () => {
    const load = vi.fn();
    render(<GlassAssetBrowser {...emptyBrowser} footer={<GlassButton onClick={load}>Load more</GlassButton>} />);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Load more' }), { key: 'Enter' });
    expect(load).toHaveBeenCalledOnce();
  });

  it('keeps the album review keyboard-active during an asynchronous selection', async () => {
    let finish!: (selected: boolean) => void;
    const pending = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    const track: AssetBrowserItem = { id: 'rain', name: 'Rain', audio: {} };
    const album = {
      id: 'nature',
      title: 'Nature',
      tracks: [track],
      count: 2,
      onToggle: () => pending,
      review: {
        title: 'Nature',
        canAllow: true,
        selection: { label: 'Select all of Nature', pressed: false as const, onToggle: () => pending },
        onApply: vi.fn(),
      },
    };
    render(<GlassAssetBrowser {...emptyBrowser} tracks={[track]} albums={[album]} />);
    const review = screen.getByRole('button', { name: 'Review Nature' });
    review.focus();
    fireEvent.click(review);
    const dialog = screen.getByRole('dialog', { name: 'Nature' });
    const select = within(dialog).getByRole('button', { name: 'Select all of Nature' });
    select.focus();
    fireEvent.click(select);
    expect(dialog).toHaveFocus();
    expect(select).toBeDisabled();
    finish(true);
    await waitFor(() => expect(select).toHaveFocus());
    expect(select).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(dialog).not.toBeInTheDocument();
    expect(review).toHaveFocus();
  });
});
