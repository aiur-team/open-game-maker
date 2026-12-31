import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { emptyBrowser, reviewOf } from './browser.testing';
import { GlassAssetBrowser } from './GlassAssetBrowser';
import type { AssetBrowserItem, AssetBrowserReview } from './types';

const knight: AssetBrowserItem = { id: 'knight', name: 'Knight', image: '/knight.png', imageMode: 'pixel' };
const song: AssetBrowserItem = { id: 'song', name: 'Song', audio: { src: '/song.mp3' } };

function open(item: AssetBrowserItem, review: Partial<AssetBrowserReview> = {}) {
  const itemReview = (asset: AssetBrowserItem) => ({
    ...reviewOf(asset),
    previews: [{ id: asset.id, image: asset.image ? { src: asset.image } : undefined, artKey: asset.audio && 'a' }],
    ...review,
  });
  const lists = item.audio ? { tracks: [item] } : { groups: [{ id: 'all', items: [item] }] };
  render(<GlassAssetBrowser {...emptyBrowser} {...lists} itemReview={itemReview} />);
  fireEvent.click(screen.getByRole('button', { name: `Review ${item.name}` }));
  return screen.getByRole('dialog', { name: item.name });
}

const viewer = () => document.querySelector<HTMLElement>('.review-viewer-root');

describe("an asset's picture, full screen", () => {
  it('opens from the picture, and Escape closes it alone and gives the picture focus', () => {
    const window_ = open(knight);
    const picture = within(window_).getByRole('button', { name: 'Full screen, Knight' });
    fireEvent.click(picture);
    expect(viewer()!.querySelector('.ogm-map-image')).toHaveAttribute('src', '/knight.png');
    expect(viewer()!.querySelector('.ogm-map-summary')).toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(viewer()).toBeNull();
    expect(window_).toBeInTheDocument();
    expect(picture).toHaveFocus();
  });

  it('closes on the close control and on Back, and leaves no history entry behind', async () => {
    const back = vi.spyOn(window.history, 'back');
    const picture = within(open(knight)).getByRole('button', { name: 'Full screen, Knight' });
    fireEvent.click(picture);
    fireEvent.click(within(viewer()!).getByRole('button', { name: 'Close' }));
    expect(viewer()).toBeNull();
    expect(back).toHaveBeenCalledOnce();
    await waitFor(() => expect(window.history.state?.__ogmTrailerFullscreen).toBeUndefined());

    fireEvent.click(picture);
    window.history.back();
    await waitFor(() => expect(viewer()).toBeNull());
    expect(picture).toHaveFocus();
    back.mockRestore();
  });

  it('keeps the Details button of an asset that has a page of its own', () => {
    const onDetails = vi.fn();
    const window_ = open(knight, { onDetails });
    fireEvent.click(within(window_).getByRole('button', { name: 'Details' }));
    expect(onDetails).toHaveBeenCalledOnce();
  });

  it('leaves a sound without a picture as it was', () => {
    const window_ = open(song);
    expect(within(window_).queryByRole('button', { name: /^Full screen/ })).toBeNull();
  });

  it('offers no full screen for a picture that did not load', () => {
    const window_ = open(knight);
    fireEvent.error(window_.querySelector('img')!);
    expect(within(window_).queryByRole('button', { name: /^Full screen/ })).toBeNull();
  });
});
