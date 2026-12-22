import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { GlassAssetBrowser } from './GlassAssetBrowser';
import type { AssetBrowserItem, GlassAssetBrowserProps } from './types';

const base: GlassAssetBrowserProps = {
  breadcrumbs: [{ id: 'audio', label: 'audio', onClick: vi.fn() }],
  selected: [],
  onToggle: vi.fn(),
  onClear: vi.fn(),
};

it('shows category and subcategory labels in Capital Case', () => {
  render(
    <GlassAssetBrowser
      {...base}
      categories={[
        {
          id: 'effects',
          label: 'sound effects',
          count: 2,
          onClick: vi.fn(),
          review: { title: 'sound effects', canAllow: true, onApply: vi.fn() },
        },
        { id: 'models', label: '3d models', count: 1, onClick: vi.fn() },
      ]}
      siblings={{
        label: 'audio styles',
        options: [{ id: 'chip', label: 'chip tune', selected: true, onClick: vi.fn() }],
      }}
    />,
  );
  expect(within(screen.getByRole('navigation')).getByRole('button', { name: 'Audio' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Sound Effects, 2 assets' })).toBeVisible();
  expect(screen.getByRole('button', { name: '3D Models, 1 assets' })).toBeVisible();
  expect(
    within(screen.getByRole('group', { name: 'Audio Styles' })).getByRole('button', { name: 'Chip Tune' }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Review Sound Effects' }));
  expect(screen.getByRole('dialog', { name: 'Sound Effects' })).toBeVisible();
});

it('puts ungrouped tracks in the shared connected list card', () => {
  render(
    <GlassAssetBrowser
      {...base}
      tracks={[
        { id: 'one', name: 'Track One' },
        { id: 'two', name: 'Track Two' },
      ]}
    />,
  );
  const list = screen.getByRole('group', { name: 'Tracks' });
  expect(list).toHaveClass('ogm-menu-list');
  expect(list.querySelectorAll(':scope > .ogm-glass-row')).toHaveLength(2);
});

it('uses the totals layout until an asset is bulk selected', () => {
  const item: AssetBrowserItem = { id: 'one', name: 'Track One' };
  const view = (selected: AssetBrowserItem[]) => (
    <GlassAssetBrowser {...base} selected={selected} draftReviews reviewTotals={{ up: 1, down: 2 }} />
  );
  const { rerender } = render(view([]));
  const frame = () => screen.getByRole('group', { name: 'Asset reviews' }).parentElement;
  expect(frame()).toHaveAttribute('data-bulk', 'false');
  rerender(view([item]));
  expect(screen.getByRole('group', { name: 'Asset selection' }).parentElement).toHaveAttribute('data-bulk', 'true');
  rerender(view([]));
  expect(frame()).toHaveAttribute('data-bulk', 'false');
});
