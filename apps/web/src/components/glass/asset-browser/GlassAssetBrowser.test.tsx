import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { GlassButton } from '../Glass';
import { GlassDialog } from '../GlassDialog';
import { GlassAssetBrowser } from './GlassAssetBrowser';
import type { AssetBrowserItem } from './types';

const assets = [{ id: 'assets', label: 'Assets', onClick: () => undefined }];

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
    ) => (
      <GlassAssetBrowser
        breadcrumbs={assets}
        categories={[{ ...category, ...media }]}
        selected={[]}
        onToggle={vi.fn()}
        onClear={vi.fn()}
      />
    );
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
        breadcrumbs={assets}
        categories={[{ id: 'visual', label: 'Visual', count: 6, images, onClick: open }]}
        selected={[]}
        onToggle={vi.fn()}
        onClear={vi.fn()}
      />,
    );
    const category = screen.getByRole('button', { name: 'Visual, 6 assets' });
    expect(category.querySelectorAll('img')).toHaveLength(4);
    fireEvent.click(category);
    expect(open).toHaveBeenCalledOnce();
    rerender(
      <GlassAssetBrowser
        breadcrumbs={assets}
        categories={[{ id: 'visual', label: 'Visual', count: 6, images, thumb: { src: '/scene.png' }, onClick: open }]}
        selected={[]}
        onToggle={vi.fn()}
        onClear={vi.fn()}
      />,
    );
    expect(category.querySelectorAll('img')).toHaveLength(1);
    expect(category.querySelector('img')).toHaveAttribute('src', '/scene.png');
    rerender(
      <GlassAssetBrowser
        breadcrumbs={assets}
        categories={[
          { id: 'visual', label: 'Visual', count: 6, images: [images[0]!, ...images], varied: true, onClick: open },
        ]}
        selected={[]}
        onToggle={vi.fn()}
        onClear={vi.fn()}
      />,
    );
    expect(Array.from(category.querySelectorAll('img'), (image) => image.getAttribute('src'))).toEqual(
      images.map(({ src }) => src),
    );
  });

  it('shows the three game states and passes the exact selected assets to the icon actions', () => {
    const knight: AssetBrowserItem = { id: 'knight', name: 'Knight', state: 'allowed', license: 'In-game' };
    const rogue: AssetBrowserItem = { id: 'rogue', name: 'Rogue', state: 'unallowed' };
    const scopeChanged = vi.fn();
    const attach = vi.fn();
    const vote = vi.fn();
    const done = vi.fn();
    function Browser() {
      const [selected, setSelected] = useState<readonly AssetBrowserItem[]>([]);
      return (
        <GlassAssetBrowser
          game={{ name: 'Dusk Helm' }}
          onScopeChange={scopeChanged}
          breadcrumbs={assets}
          groups={[{ id: 'pack', items: [knight, rogue] }]}
          selected={selected}
          onToggle={(item) => setSelected([item])}
          onClear={() => setSelected([])}
          onAttach={attach}
          selectionVote={{ canAllow: true, onVote: vote, onDone: done }}
        />
      );
    }
    render(<Browser />);
    expect(screen.getByRole('button', { name: 'Allowed', pressed: true })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'All assets' }));
    expect(scopeChanged).toHaveBeenCalledWith('all');
    expect(screen.queryByText('In-game')).not.toBeInTheDocument();
    const select = screen.getByRole('button', { name: 'Select Knight' });
    expect(select).toHaveAttribute('data-vote', 'want');
    expect(screen.getByRole('button', { name: 'Rogue, Not yet allowed' })).toHaveAttribute(
      'data-asset-state',
      'unallowed',
    );
    fireEvent.click(select);
    expect(select).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Knight, Allowed' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Thumbs down on the selection' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply to the selection' }));
    fireEvent.click(screen.getByRole('button', { name: 'Attach to chat' }));
    expect(vote).toHaveBeenCalledWith('avoid');
    expect(done).toHaveBeenCalledOnce();
    expect(attach).toHaveBeenCalledWith([knight]);
    fireEvent.click(screen.getByRole('button', { name: 'Clear the selection' }));
    expect(select).toHaveAttribute('aria-pressed', 'false');
  });

  it('opens the recorded dislike in the inner drawer, traps focus and lets the user allow it', () => {
    const item: AssetBrowserItem = {
      id: 'wizard',
      name: 'Wizard',
      state: 'disliked',
      dislike: { at: '2026-12-11T20:00:00Z', note: 'Skip this Wizard', source: 'Wizard review card' },
    };
    const onAllow = vi.fn();
    const onToggle = vi.fn();
    const closeOuter = vi.fn();
    render(
      <GlassDialog title="Add assets" onClose={closeOuter}>
        <GlassAssetBrowser
          game={{ name: 'Dusk Helm' }}
          scope="all"
          surface="drawer"
          breadcrumbs={assets}
          groups={[{ id: 'pack', items: [item] }]}
          selected={[]}
          onToggle={onToggle}
          onClear={vi.fn()}
          onRestore={onAllow}
        />
      </GlassDialog>,
    );
    const wizard = screen.getByRole('button', { name: 'Wizard, Disliked' });
    fireEvent.click(wizard);
    const sheet = screen.getByRole('dialog', { name: 'Wizard' });
    expect(within(sheet).getByText('Skip this Wizard')).toBeVisible();
    expect(within(sheet).getByText('Wizard review card')).toBeVisible();
    expect(sheet.querySelector('time')).toHaveAttribute('datetime', item.dislike!.at);
    expect(within(sheet).getByRole('button', { name: 'Keep hidden' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
    expect(within(sheet).getByRole('button', { name: 'Allow' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(closeOuter).not.toHaveBeenCalled();
    expect(sheet).not.toBeInTheDocument();
    fireEvent.click(wizard);
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    expect(onAllow).toHaveBeenCalledWith([item]);
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('keeps the running vote totals and selected count separate until clearing restores Send', () => {
    const items = ['Dawn', 'Day', 'Dusk', 'Night', 'Sunrise'].map((name) => ({ id: name, name }));
    const onSend = vi.fn();
    function Browser() {
      const [selection, setSelection] = useState(items);
      return (
        <GlassAssetBrowser
          breadcrumbs={assets}
          selected={selection}
          reviewTotals={{ up: 1, down: 2 }}
          reviewQueue={{ up: 1, down: 2, notes: 1, count: 3, onSend }}
          onToggle={vi.fn()}
          onClear={() => setSelection([])}
        />
      );
    }
    render(<Browser />);
    const selection = screen.getByRole('group', { name: 'Asset selection' });
    const running = screen.getByRole('status', { name: 'So far: 1 thumbs up, 2 thumbs down' });
    expect(selection).not.toContainElement(running);
    expect(selection).toHaveTextContent('5 selected');
    expect(selection.querySelectorAll('.asset-browser-selection-stack > span')).toHaveLength(4);
    expect(screen.queryByRole('button', { name: 'Send 3 reviews to Talk' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear the selection' }));
    expect(running).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send 3 reviews to Talk' }));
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
      <GlassAssetBrowser
        breadcrumbs={assets}
        tracks={[track]}
        selected={[]}
        onToggle={vi.fn()}
        onClear={vi.fn()}
        loadWaveform={load}
      />,
    );
    expect(screen.getByRole('button', { name: 'Play Rain' }).querySelector('img')).toHaveAttribute('src', '/album.png');
    expect(screen.getByText('1:05')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Select Rain' })).toHaveAccessibleDescription('1:05');
    expect(container.querySelector('.catalogue-waveform-base')).toHaveAttribute('d', 'M0 25H100');
    await waitFor(() =>
      expect(container.querySelector('.catalogue-waveform-base')).not.toHaveAttribute('d', 'M0 25H100'),
    );
    expect(load).toHaveBeenCalledWith('/rain-peaks.json', expect.anything());
  });

  it('handles Enter on the shared browser pagination button', () => {
    const load = vi.fn();
    render(
      <GlassAssetBrowser
        breadcrumbs={assets}
        selected={[]}
        onToggle={vi.fn()}
        onClear={vi.fn()}
        footer={<GlassButton onClick={load}>Load more</GlassButton>}
      />,
    );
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
    render(
      <GlassAssetBrowser
        breadcrumbs={assets}
        tracks={[track]}
        albums={[album]}
        trackReview={() => ({ ...album.review, title: track.name })}
        selected={[]}
        onToggle={vi.fn()}
        onClear={vi.fn()}
      />,
    );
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
