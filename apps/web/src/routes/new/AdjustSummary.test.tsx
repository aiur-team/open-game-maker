import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AdjustSummary } from './AdjustSummary';
import { emptyAdjustSelection, toggleAdjustChoice } from './adjust-selection';

const inventory = vi.hoisted(() => ({ atlasOverride: false }));
vi.mock('./adjust-inventory', () => ({
  loadAdjustInventory: async () => [
    { id: 'sprite', title: 'Hero', kind: 'sprite', packId: 'p', setIds: ['set'], thumbnail: '/hero.png' },
    { id: 'sheet', title: 'Sheet', kind: 'sheet', packId: 'p', setIds: ['set'] },
    { id: 'map', title: 'Map', kind: 'map', packId: 'p', setIds: ['set'], thumbnail: '/map.png' },
    { id: 'music', title: 'Song', kind: 'music', packId: 'p', setIds: ['set'] },
    { id: 'sfx', title: 'Sound', kind: 'sfx', packId: 'p', setIds: ['set'] },
    ...(inventory.atlasOverride
      ? [
          {
            id: 't1:angais-pixel-art-atlas/sprites/1@1.4m',
            title: 'Sprite',
            kind: 'sprite',
            packId: 'angais-pixel-art-atlas',
            setIds: ['set'],
          },
        ]
      : []),
  ],
}));
vi.mock('./adjust-catalog', () => ({
  fetchAdjustUsage: async () => 2,
  fetchAdjustPage: async () => ({ facets: { kind: { sprite: 1_400_000 } } }),
}));

it('counts the wanted inventory by type and returns to editing', async () => {
  let selection = toggleAdjustChoice(emptyAdjustSelection(), 'set', 'set', 'want');
  selection = toggleAdjustChoice(selection, 'asset', 'map', 'avoid');
  const onReady = vi.fn();
  const onEdit = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AdjustSummary
        styles={[
          {
            id: 'set',
            label: 'Set',
            familyId: 'iso',
            views: [],
            packs: [{ id: 'p', name: 'Pack', thumbnailUrl: null, aiGenerated: false }],
          },
        ]}
        selection={selection}
        allowAiGenerated
        onEdit={onEdit}
        onReady={onReady}
      />
    </QueryClientProvider>,
  );
  expect(await screen.findByLabelText('Sprites: 2')).toBeInTheDocument();
  expect(await screen.findByLabelText('Used in 2 games')).toBeInTheDocument();
  expect(screen.getByLabelText('Maps: 0')).toBeInTheDocument();
  expect(screen.getByLabelText('Music: 1')).toBeInTheDocument();
  expect(screen.getByLabelText('SFX: 1')).toBeInTheDocument();
  const wanted = screen.getByRole('region', { name: 'Wanted' });
  const unwanted = screen.getByRole('region', { name: 'Not wanted' });
  expect(within(wanted).getByRole('heading', { name: '1 wanted' })).toBeVisible();
  expect(within(unwanted).getByRole('button', { name: /Map/ })).toBeVisible();
  fireEvent.click(within(wanted).getByRole('button', { name: /Set/ }));
  expect(onEdit).toHaveBeenCalled();
  await waitFor(() => expect(onReady).toHaveBeenLastCalledWith(true));
});

it('counts an admitted atlas without downloading its sprites', async () => {
  const atlas = 'angais-pixel-art-atlas';
  inventory.atlasOverride = true;
  let selection = toggleAdjustChoice(emptyAdjustSelection(), 'pack', atlas, 'want');
  selection = toggleAdjustChoice(selection, 'asset', `t1:${atlas}/sprites/1@1.4m`, 'avoid');
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AdjustSummary
        styles={[
          {
            id: 'set',
            label: 'Set',
            familyId: 'f',
            views: [],
            packs: [{ id: atlas, name: 'Atlas', thumbnailUrl: null, aiGenerated: true }],
          },
        ]}
        selection={selection}
        allowAiGenerated
        onEdit={() => {}}
        onReady={() => {}}
      />
    </QueryClientProvider>,
  );
  expect(await screen.findByLabelText('Sprites: 1399999')).toBeInTheDocument();
  inventory.atlasOverride = false;
});

it('shows only pixel art unsmoothed, for sets, packs and single assets', async () => {
  let selection = emptyAdjustSelection();
  for (const id of ['pixel', 'smooth']) {
    selection = toggleAdjustChoice(selection, 'set', id, 'want');
    selection = toggleAdjustChoice(selection, 'pack', `${id}-pack`, 'want');
  }
  for (const id of ['sprite', 'map']) selection = toggleAdjustChoice(selection, 'asset', id, 'want');
  const { container } = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AdjustSummary
        styles={['pixel', 'smooth'].map((id) => ({
          id,
          label: `${id} set`,
          familyId: id === 'pixel' ? 'pixel-art' : 'isometric-2d',
          views: [],
          packs: [{ id: `${id}-pack`, name: `${id} pack`, thumbnailUrl: `/${id}.png`, aiGenerated: false }],
        }))}
        selection={selection}
        allowAiGenerated
        onEdit={() => {}}
        onReady={() => {}}
      />
    </QueryClientProvider>,
  );
  await screen.findByText('Hero');
  const rows = [...container.querySelectorAll('.srow')].map((row) => [
    row.querySelector('.t')!.textContent,
    row.querySelector('img')!.className,
  ]);
  expect(rows).toEqual([
    ['pixel set', 'px'],
    ['smooth set', ''],
    ['pixel pack', 'px'],
    ['smooth pack', ''],
    ['Hero', 'px'],
    ['Map', ''],
  ]);
});
