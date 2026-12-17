import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { FamilyStep } from './FamilyStep';
import { pickerFamilies, type CatalogFamily, type CatalogPack } from './catalog';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'maker' } } }) }));

const scene = '/api/catalog/style-sets/iso/scene.png';
const thumbnail = `/api/catalog/taxonomy/thumbnails/${'a'.repeat(64)}`;
const pack = (id: string, thumbnailUrl: string | null = null): CatalogPack => ({
  id,
  name: id,
  thumbnailUrl,
  aiGenerated: false,
});

const catalog: CatalogFamily[] = [
  {
    id: 'isometric-2d',
    label: 'Isometric 2D',
    views: ['iso'],
    creationChoice: true,
    packs: [],
    sets: [
      {
        id: 'iso',
        label: 'Isometric set',
        pickerFamilies: ['pixel-art'],
        vendors: [],
        traits: {},
        packs: [pack('iso-pack'), pack('shared-pack')],
        showcase: { stops: [{ id: 'scene', label: 'Scene', startSeconds: 0, region: { posterUrl: scene } }] },
      },
      {
        id: 'iso-extra',
        label: 'Another set',
        pickerFamilies: [],
        vendors: [],
        traits: {},
        packs: [pack('shared-pack')],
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

function renderFamilies(families = catalog) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <FamilyStep families={pickerFamilies(families)} catalog={families} suggestedTags={[]} onOpen={vi.fn()} />
    </QueryClientProvider>,
  );
  return client;
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation((input: RequestInfo | URL) => {
      if (String(input).includes('/usage?')) return Promise.resolve(Response.json({ count: 7 }));
      return Promise.resolve(
        Response.json({
          version: 1,
          thumbnails: {
            '["visual","pixel-art","artist","environment","pixel-pack"]': { url: thumbnail },
          },
        }),
      );
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('uses catalogue scene art and shows one badge for distinct packs', () => {
  renderFamilies();
  const tile = screen.getByRole('button', { name: 'Isometric' });
  expect(tile.querySelector('img')).toHaveAttribute('src', scene);
  expect(within(tile).getByLabelText('2 packs')).toHaveClass('ngames');
  expect(tile.querySelectorAll('.ngames')).toHaveLength(1);
  expect(tile.querySelector('.ogm-adjust-drill-count')).not.toBeInTheDocument();
  expect(tile).toHaveAccessibleDescription('2 packs');
  expect(within(tile).queryByLabelText('Used in 7 games')).not.toBeInTheDocument();
});

it("draws the NgLook board's tile markup: look.on, .im art with the board's pixel-art class, .nm label", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <FamilyStep
        families={pickerFamilies(catalog)}
        catalog={catalog}
        selected="iso"
        suggestedTags={[]}
        onOpen={vi.fn()}
      />
    </QueryClientProvider>,
  );
  const iso = screen.getByRole('button', { name: 'Isometric' });
  expect(iso).toHaveClass('look', 'on');
  expect(iso.querySelector(':scope > .im > img')).toHaveAttribute('src', scene);
  expect(iso.querySelector(':scope > .nm')).toHaveTextContent('Isometric');
  const pixel = screen.getByRole('button', { name: 'Pixel art' });
  expect(pixel).toHaveClass('look');
  expect(pixel).not.toHaveClass('on');
  await waitFor(() => expect(pixel.querySelector('.im > img')).toHaveClass('px'));
});

it('uses the catalogue thumbnail for an aliased family and keeps the placeholder while it loads', async () => {
  const withoutScene = catalog.map((family) => ({
    ...family,
    sets: family.sets.map((set) => ({ ...set, showcase: undefined })),
  }));
  renderFamilies(withoutScene);
  const tile = screen.getByRole('button', { name: 'Pixel art' });
  expect(tile.querySelector('.im svg')).toBeInTheDocument();
  expect(within(tile).getByLabelText('3 packs')).toBeVisible();
  await waitFor(() => expect(tile.querySelector('img')).toHaveAttribute('src', thumbnail));
});

it('uses an eligible aliased set when the family has no art of its own', () => {
  renderFamilies();
  const tile = screen.getByRole('button', { name: 'Pixel art' });
  expect(tile.querySelector('img')).toHaveAttribute('src', scene);
});

it.each(['2d', 'unknown'])(
  'finds a pack thumbnail when the catalogue classifies it under visual/%s',
  async (branch) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json({
          version: 1,
          thumbnails: { [JSON.stringify(['visual', branch, 'artist', 'environment', 'iso-pack'])]: { url: thumbnail } },
        }),
      ),
    );
    renderFamilies(
      catalog.map((family) => ({ ...family, sets: family.sets.map((set) => ({ ...set, showcase: undefined })) })),
    );
    const tile = screen.getByRole('button', { name: 'Isometric' });
    await waitFor(() => expect(tile.querySelector('img')).toHaveAttribute('src', thumbnail));
  },
);

it('tries the next image, falls back to the icon, and retries after a catalogue refresh', async () => {
  const failed = [{ ...catalog[1]!, packs: [pack('pixel-pack', '/blobs/sha256/example')] }];
  const client = renderFamilies(failed);
  const tile = screen.getByRole('button', { name: 'Pixel art' });
  await waitFor(() => expect(tile.querySelector('img')).toHaveAttribute('src', thumbnail));
  fireEvent.error(tile.querySelector('img')!);
  expect(tile.querySelector('img')).toHaveAttribute('src', '/blobs/sha256/example');
  fireEvent.error(tile.querySelector('img')!);
  expect(tile.querySelector('img')).not.toBeInTheDocument();
  expect(tile.querySelector('.im svg')).toBeInTheDocument();
  expect(within(tile).getByLabelText('1 pack')).toBeVisible();

  const key = ['asset-browser-thumbnails', 'maker', undefined, 'allowed'];
  const state = client.getQueryState(key)!;
  act(() => client.setQueryData(key, state.data, { updatedAt: state.dataUpdatedAt + 1 }));
  await waitFor(() => expect(tile.querySelector('img')).toHaveAttribute('src', thumbnail));
});

it('shows a zero pack count when a family has no packs', () => {
  renderFamilies([{ ...catalog[1]!, packs: [], sets: [] }]);
  const tile = screen.getByRole('button', { name: 'Pixel art' });
  expect(within(tile).getByLabelText('0 packs')).toBeVisible();
  expect(tile).toHaveAccessibleDescription('0 packs');
});

it('tries the base image when a higher-density thumbnail fails', async () => {
  const thumbnail2x = `/api/catalog/taxonomy/thumbnails/${'b'.repeat(64)}`;
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      Response.json({
        version: 1,
        thumbnails: {
          '["visual","pixel-art","artist","environment","pixel-pack"]': {
            url: thumbnail,
            url2x: thumbnail2x,
          },
        },
      }),
    ),
  );
  renderFamilies([catalog[1]!]);
  const tile = screen.getByRole('button', { name: 'Pixel art' });
  await waitFor(() =>
    expect(tile.querySelector('img')).toHaveAttribute('srcset', `${thumbnail} 1x, ${thumbnail2x} 2x`),
  );
  fireEvent.error(tile.querySelector('img')!);
  expect(tile.querySelector('img')).toHaveAttribute('src', thumbnail);
  expect(tile.querySelector('img')).not.toHaveAttribute('srcset');
});
