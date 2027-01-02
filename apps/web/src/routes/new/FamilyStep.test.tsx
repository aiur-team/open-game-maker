import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ICONS } from '../../icons';
import { FamilyStep } from './FamilyStep';
import { pickerFamilies, type CatalogFamily, type CatalogPack } from './catalog';

const pack = (id: string): CatalogPack => ({ id, name: id, thumbnailUrl: null, aiGenerated: false });

const catalog: CatalogFamily[] = [
  {
    id: 'isometric-2d',
    label: 'Isometric',
    views: ['iso'],
    creationChoice: true,
    packs: [pack('iso-pack'), pack('shared-pack'), pack('not-a-set')],
    sets: [
      {
        id: 'iso',
        label: 'Isometric set',
        pickerFamilies: [],
        vendors: [],
        traits: {},
        packs: [pack('iso-pack'), pack('shared-pack')],
      },
      {
        id: 'iso-extra',
        label: 'Another set',
        creationChoice: false,
        pickerFamilies: [],
        vendors: [],
        traits: {},
        packs: [pack('shared-pack'), pack('accessory')],
      },
    ],
  },
  {
    id: 'pixel-art',
    label: 'Pixel art',
    views: ['side'],
    creationChoice: true,
    packs: [pack('pixel-pack')],
    sets: [],
  },
];

function renderFamilies(families = catalog, selected?: string) {
  const onOpen = vi.fn();
  render(<FamilyStep catalog={families} families={pickerFamilies(families)} selected={selected} onOpen={onOpen} />);
  return onOpen;
}

afterEach(cleanup);

it('shows the approved family scene and counts distinct owned packs including non-creation accessories', () => {
  renderFamilies();
  const tile = screen.getByRole('button', { name: 'Isometric' });
  expect(tile.querySelector('img')).toHaveAttribute('src', '/api/catalog/style-families/isometric-2d/thumbnail');
  expect(within(tile).getByLabelText('4 packs')).toHaveClass('ngames');
  expect(tile.querySelectorAll('.ngames')).toHaveLength(1);
  expect(tile).toHaveAccessibleDescription('4 packs');
});

it('draws the board markup with selected ring, full scene art, and the chosen pack beside the style', () => {
  const onOpen = renderFamilies(catalog, 'iso');
  const iso = screen.getByRole('button', { name: 'Isometric · Isometric set' });
  expect(iso).toHaveClass('look', 'on');
  expect(iso.querySelector(':scope > .im > img')).toBeInTheDocument();
  expect(iso.querySelector(':scope > .nm')).toHaveTextContent(/^Isometric · Isometric set$/);
  const pixel = screen.getByRole('button', { name: 'Pixel art' });
  expect(pixel).toHaveClass('look');
  expect(pixel.querySelector(':scope > .nm')).toHaveTextContent(/^Pixel art$/);
  expect(pixel).not.toHaveClass('on');
  expect(pixel.querySelector('.im > img')).not.toHaveClass('px');
  fireEvent.click(pixel);
  expect(onOpen).toHaveBeenCalledWith('pixel-art');
});

it('keeps an isometric set selected when its old Pixel art picker alias is gone', () => {
  render(
    <FamilyStep
      families={pickerFamilies(catalog)}
      catalog={catalog}
      selected="iso"
      selectedPickerFamilyId="pixel-art"
      onOpen={vi.fn()}
    />,
  );
  expect(screen.getByRole('button', { name: 'Isometric · Isometric set' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Pixel art' })).toHaveAttribute('aria-pressed', 'false');
});

it('uses the catalogue scene URL and keeps AI provenance out of the tile controls and labels', () => {
  renderFamilies([
    {
      ...catalog[1]!,
      id: 'detailed-low-poly',
      label: 'Detailed low poly',
      thumbnail: { url: '/api/catalog/style-families/detailed-low-poly/thumbnail?v=approved', aiGenerated: true },
    },
  ]);
  const tile = screen.getByRole('button', { name: 'Detailed low poly' });
  expect(tile.querySelector('img')).toHaveAttribute(
    'src',
    '/api/catalog/style-families/detailed-low-poly/thumbnail?v=approved',
  );
  expect(tile).toHaveAccessibleDescription('1 pack');
  expect(within(tile).queryByLabelText(/AI-generated/i)).not.toBeInTheDocument();
});

it('keeps the approved scene art and count independent of cross-family picker aliases', () => {
  const aliased = [
    { ...catalog[0]!, sets: catalog[0]!.sets.map((set) => ({ ...set, pickerFamilies: ['pixel-art'] })) },
    catalog[1]!,
  ];
  renderFamilies(aliased);
  const tile = screen.getByRole('button', { name: 'Pixel art' });
  expect(tile.querySelector('img')).toHaveAttribute('src', '/api/catalog/style-families/pixel-art/thumbnail');
  expect(tile).toHaveAccessibleDescription('1 pack');
});

it('falls back to the icon if its approved scene fails, preserving access to the choice and count', () => {
  const onOpen = renderFamilies();
  const tile = screen.getByRole('button', { name: 'Pixel art' });
  fireEvent.error(tile.querySelector('img')!);
  expect(tile.querySelector('img')).not.toBeInTheDocument();
  expect(tile.querySelector('.im svg')).toBeInTheDocument();
  expect(within(tile).getByLabelText('1 pack')).toBeVisible();
  fireEvent.click(tile);
  expect(onOpen).toHaveBeenCalledWith('pixel-art');
});

it('shows no count on a look without packs, as on the board', () => {
  renderFamilies([{ ...catalog[1]!, packs: [], sets: [] }]);
  const tile = screen.getByRole('button', { name: 'Pixel art' });
  expect(within(tile).queryByLabelText('0 packs')).not.toBeInTheDocument();
  expect(tile).toHaveAccessibleDescription('0 packs');
});

it('falls back to the shared pencil when the Sketch family scene fails', () => {
  renderFamilies([{ ...catalog[1]!, id: 'sketch', label: 'Sketch' }]);
  const pencil = new DOMParser().parseFromString(ICONS.edit!, 'text/html').querySelector('svg')!.outerHTML;
  const sketch = screen.getByRole('button', { name: 'Sketch' });
  fireEvent.error(sketch.querySelector('.im img')!);
  expect(sketch.querySelector('.im svg')?.outerHTML).toBe(pencil);
});

it('retries the approved scene when the catalogue refreshes after an image failure', () => {
  const props = { catalog, families: pickerFamilies(catalog), onOpen: vi.fn() };
  const { rerender } = render(<FamilyStep {...props} catalogRevision={1} />);
  const tile = screen.getByRole('button', { name: 'Pixel art' });
  fireEvent.error(tile.querySelector('img')!);
  expect(tile.querySelector('img')).not.toBeInTheDocument();
  rerender(<FamilyStep {...props} catalogRevision={2} />);
  expect(tile.querySelector('img')).toBeInTheDocument();
});
