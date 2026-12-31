import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { AssetBrowser } from './AssetBrowser';
import { resetLocalReviewDrafts } from './local-reviews';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: null }) }));
afterEach(() => {
  cleanup();
  resetLocalReviewDrafts();
  vi.unstubAllGlobals();
});

const tile = (title: string) => ({
  id: title.toLowerCase(),
  title,
  kind: 'sprite',
  pack: { id: 'pack', title: 'Pack' },
  license: 'CC0-1.0',
  rights: { uses: ['in-game'], attribution: null },
  previews: { thumb: `/api/catalog/media/${title.toLowerCase()}.png` },
  usedIn: [],
});

function openDrawer(page: object, onAttach = vi.fn()) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.includes('/assets/allowlist')) return Response.json({ ok: true, assets: [] });
      if (url === '/api/catalog/browser') return Response.json({ trail: [], packs: {}, nextCursor: null, ...page });
      return Response.json([]);
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AssetBrowser surface="drawer" game={{ id: 'game', name: 'Sample' }} reviewDraftKey="draft" onAttach={onAttach} />
    </QueryClientProvider>,
  );
}

it('shows the whole asset in its review window', { timeout: 30_000 }, async () => {
  openDrawer({ categories: [], assets: [tile('Knight')] });
  fireEvent.click(await screen.findByRole('button', { name: 'Review Knight' }, { timeout: 5000 }));
  const previews = screen.getByRole('dialog', { name: 'Knight' }).querySelector('.asset-browser-review-previews');
  expect(previews).toHaveAttribute('data-count', 'one');
  expect(previews!.querySelector('img')!.getAttribute('src')).toContain('knight.png');
});

it('reviews a selection with a note in one window and folds it into the totals', { timeout: 30_000 }, async () => {
  openDrawer({ categories: [], assets: ['Knight', 'Mage', 'Archer'].map(tile) });
  for (const name of ['Knight', 'Mage'])
    fireEvent.click(await screen.findByRole('checkbox', { name: `Select ${name}` }, { timeout: 5000 }));
  fireEvent.click(screen.getByRole('button', { name: 'Add a note to the selection' }));

  const dialog = screen.getByRole('dialog', { name: '2 selected' });
  const previews = dialog.querySelectorAll('.asset-browser-review-previews img');
  expect([...previews].map((image) => image.getAttribute('src'))).toEqual([
    expect.stringContaining('knight.png'),
    expect.stringContaining('mage.png'),
  ]);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Thumbs down' }));
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Note' }), { target: { value: 'Too dark' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.queryByRole('group', { name: 'Asset selection' })).toBeNull();
  expect(screen.getByRole('status', { name: '0 thumbs up, 2 thumbs down, 2 notes' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Review Knight, thumbs down, has a note' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Review Mage, thumbs down, has a note' })).toBeVisible();
});

it('rates a selection from its bar, and has one check for that and for the chat', { timeout: 30_000 }, async () => {
  const onAttach = vi.fn();
  openDrawer({ categories: [], assets: ['Knight', 'Mage', 'Archer'].map(tile) }, onAttach);
  for (const name of ['Knight', 'Mage'])
    fireEvent.click(await screen.findByRole('checkbox', { name: `Select ${name}` }, { timeout: 5000 }));
  const bar = within(screen.getByRole('group', { name: 'Asset selection' }));
  expect(bar.getByRole('button', { name: 'Attach to chat' })).toBeEnabled();
  fireEvent.click(bar.getByRole('button', { name: 'Thumbs up on the selection' }));
  expect(bar.queryByRole('button', { name: 'Attach to chat' })).toBeNull();
  fireEvent.click(bar.getByRole('button', { name: 'Apply to the selection' }));
  expect(screen.queryByRole('group', { name: 'Asset selection' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Review Knight, thumbs up' })).toBeVisible();
  expect(onAttach).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Archer' }));
  fireEvent.click(screen.getByRole('button', { name: 'Attach to chat' }));
  await waitFor(() => expect(onAttach).toHaveBeenCalledOnce());
  expect(onAttach.mock.calls[0]![0]).toEqual([
    expect.objectContaining({ id: 'knight', review: 'want' }),
    expect.objectContaining({ id: 'mage', review: 'want' }),
    expect.objectContaining({ id: 'archer' }),
  ]);
});

it('keeps the bulk selection while reviewing a separate asset', { timeout: 30_000 }, async () => {
  openDrawer({ categories: [], assets: ['Knight', 'Mage', 'Archer'].map(tile) });
  for (const name of ['Knight', 'Mage'])
    fireEvent.click(await screen.findByRole('checkbox', { name: `Select ${name}` }, { timeout: 5000 }));
  fireEvent.click(screen.getByRole('button', { name: 'Review Archer' }));
  const review = within(screen.getByRole('dialog', { name: 'Archer' }));
  fireEvent.click(review.getByRole('button', { name: 'Thumbs up' }));
  fireEvent.change(review.getByRole('textbox', { name: 'Note' }), { target: { value: 'For the archers' } });
  fireEvent.click(review.getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  for (const name of ['Knight', 'Mage'])
    expect(screen.getByRole('checkbox', { name: `Select ${name}` })).toHaveAttribute('aria-checked', 'true');
  expect(screen.getByRole('checkbox', { name: 'Select Archer, thumbs up, has a note' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  expect(screen.getByRole('button', { name: 'Review Archer, thumbs up, has a note' })).toBeVisible();
  expect(screen.queryByRole('button', { name: /Details for/ })).toBeNull();
});

it('marks the top categories with line icons instead of pictures', { timeout: 30_000 }, async () => {
  const categories = ['Visual', 'Audio', 'Animation', 'Tools'].map((label) => ({
    id: label.toLowerCase(),
    label,
    packs: 2,
    count: 5,
    samples: ['Knight', 'Mage', 'Archer', 'Druid', 'Rogue'].map(tile),
  }));
  openDrawer({ categories, assets: [] });
  for (const { label } of categories) {
    const card = await screen.findByRole('button', { name: `${label}, 5 assets` }, { timeout: 5000 });
    expect(card.querySelector('img')).toBeNull();
    expect(card.querySelector('.catalogue-image-fallback svg')).not.toBeNull();
  }
});

it('shows no licence labels on asset tiles', { timeout: 30_000 }, async () => {
  const { container } = openDrawer({ categories: [], assets: ['Knight', 'Mage'].map(tile) });
  expect(await screen.findByRole('button', { name: 'Review Knight' }, { timeout: 5000 })).toBeVisible();
  expect(container.ownerDocument.querySelector('.catalogue-licence')).toBeNull();
});
