import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { emptyBrowser, reviewOf } from './browser.testing';
import { GlassAssetBrowser } from './GlassAssetBrowser';
import type { AssetBrowserItem, AssetBrowserVote, GlassAssetBrowserProps } from './types';

/*
 * Kevin 2026-12-25 (#4048): "if you click on the image directly, if it's a category, it just opens the category
 * subcategory assets. If it is a asset on its own, it opens the asset modal that has the notes and thumb buttons. If
 * it's either, the top right button should open the modal to review that particular category or asset."
 */
const openCategory = vi.fn();
const openAlbum = vi.fn();
const toggleCategory = vi.fn();
const knight: AssetBrowserItem = { id: 'knight', name: 'Knight' };
const rain: AssetBrowserItem = { id: 'rain', name: 'Rain', audio: {} };
const review = (title: string, vote?: AssetBrowserVote) => ({ title, vote, canAllow: true, onApply: vi.fn() });

function show(props: Partial<GlassAssetBrowserProps> = {}, vote?: AssetBrowserVote) {
  const category = { id: 'trees', label: 'Trees', count: 9, onClick: openCategory, review: review('Trees', vote) };
  return render(
    <GlassAssetBrowser
      {...emptyBrowser}
      categories={[{ ...category, selection: { state: 'mixed', onToggle: toggleCategory } }]}
      groups={[{ id: 'pack', items: [knight] }]}
      tracks={[rain]}
      albums={[
        { id: 'nature', title: 'Nature', count: 1, tracks: [rain], onOpen: openAlbum, review: review('Nature') },
      ]}
      view={{ title: 'Pixel', count: 10, selected: false, onToggle: vi.fn() }}
      itemReview={(item) => ({ ...reviewOf(item), vote })}
      onOpenAsset={vi.fn()}
      {...props}
    />,
  );
}
const button = (name: string) => screen.getByRole('button', { name });

it('goes into a category or an album from its picture, and opens the window of a single asset', () => {
  show();
  fireEvent.click(button('Trees, 9 assets'));
  fireEvent.click(button('Nature, 1 tracks'));
  expect(openCategory).toHaveBeenCalledOnce();
  expect(openAlbum).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(button('Review Knight'));
  expect(screen.getByRole('dialog', { name: 'Knight' })).toBeVisible();
});

it.each([
  ['Review Trees', 'Trees', false],
  ['Rate all of Nature', 'Nature', false],
  ['Rate Knight', 'Knight', true],
  ['Rate Rain', 'Rain', true],
])('reviews with the corner button: %s', (name, title, details) => {
  show();
  fireEvent.click(button(name));
  const dialog = within(screen.getByRole('dialog', { name: title }));
  expect(dialog.getByRole('button', { name: 'Thumbs up' })).toBeVisible();
  // Going in is what the picture of a category does, so only a single asset has a page of its own to offer.
  expect(!!dialog.queryByRole('button', { name: 'Details' })).toBe(details);
});

it('shows a message where nothing was rated yet, and the given thumb after that', () => {
  const drawing = (name: string) => button(name).querySelector('svg')!.innerHTML;
  const { unmount } = show();
  const unrated = drawing('Rate Knight');
  expect(unrated).not.toBe('');
  expect(drawing('Review Trees')).toBe(unrated);
  unmount();
  show({}, 'avoid');
  expect(button('Rate Knight, thumbs down')).toHaveAttribute('data-vote', 'avoid');
  expect(drawing('Rate Knight, thumbs down')).not.toBe(unrated);
  expect(drawing('Review Trees, thumbs down')).toBe(drawing('Rate Knight, thumbs down'));
});

it('turns every corner button into a checkbox, and leaves the pictures as they were', () => {
  const onToggle = vi.fn();
  const onClear = vi.fn();
  show({ onToggle, onClear });
  expect(screen.queryByRole('checkbox', { name: /^Select/ })).toBeNull();
  expect(screen.queryByText('Select all')).toBeNull();
  const several = button('Select several');
  expect(several).toHaveAttribute('aria-pressed', 'false');
  expect(several).toHaveTextContent('');
  fireEvent.click(several);
  expect(several).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('Select all')).toBeVisible();

  const trees = screen.getByRole('checkbox', { name: 'Select all of Trees' });
  expect(trees).toBePartiallyChecked();
  fireEvent.click(trees);
  expect(toggleCategory).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Knight' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Rain' }));
  expect(onToggle.mock.calls).toEqual([[knight], [rain]]);
  expect(screen.queryByRole('dialog')).toBeNull();

  openCategory.mockClear();
  fireEvent.click(button('Trees, 9 assets'));
  expect(openCategory).toHaveBeenCalledOnce();
  fireEvent.click(button('Review Knight'));
  expect(screen.getByRole('dialog', { name: 'Knight' })).toBeVisible();

  fireEvent.click(several);
  expect(onClear).toHaveBeenCalledOnce();
  expect(screen.queryByRole('checkbox', { name: /^Select/ })).toBeNull();
});

it('keeps the given thumb in a checkbox until it is checked, and says it in the name', () => {
  const vote = 'avoid';
  const { unmount } = show({}, vote);
  const badge = (element: HTMLElement) => [element.dataset.vote, element.querySelector('svg')?.innerHTML];
  const rated = badge(button('Rate Knight, thumbs down'));
  expect(rated).toEqual(['avoid', expect.stringMatching(/./)]);
  fireEvent.click(button('Select several'));
  for (const name of ['Select Knight, thumbs down', 'Select Rain, thumbs down'])
    expect(badge(screen.getByRole('checkbox', { name }))).toEqual(rated);
  // Part of Trees is selected: its own state comes before the thumb.
  expect(screen.getByRole('checkbox', { name: 'Select all of Trees, thumbs down' }).dataset.vote).toBeUndefined();
  unmount();

  show({ selected: [knight] }, vote);
  fireEvent.click(button('Select several'));
  const checked = screen.getByRole('checkbox', { name: 'Select Knight, thumbs down' });
  expect(checked).toBeChecked();
  expect(checked.dataset.vote).toBeUndefined();
  expect(badge(checked)[1]).not.toBe(rated[1]);
});

it('marks only what opens as a stack', () => {
  const { container } = show();
  const stacks = [...container.querySelectorAll('[data-opens]')];
  expect(stacks.map((stack) => stack.textContent)).toEqual([expect.stringContaining('Trees'), 'Nature']);
});
