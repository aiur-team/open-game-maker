import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { AssetBrowser } from './AssetBrowser';
import type { BrowseParams } from './data';

const titles: Record<string, string> = {
  knights: 'SSI Knights',
  tiles: 'Desert Tileset (Smallscaleint)',
  album: 'Chip Album',
};
const asset = (id: string, pack: string, kind = 'sprite', image = id) => ({
  id,
  title: id,
  kind,
  pack: { id: pack, title: titles[pack] },
  license: 'CC0',
  rights: { uses: ['in-game'], attribution: null },
  previews: { thumb: `/api/catalog/${image}.webp` },
});

afterEach(() => vi.unstubAllGlobals());

/** Narrows assets, facets and counts together, as POST /api/catalog/browser does. */
function serve(library: ReturnType<typeof asset>[], { categories = false, tabletop = false } = {}) {
  const requests: BrowseParams[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/packs'))
        return Response.json({ packs: Object.entries(titles).map(([id, title]) => ({ id, title })) });
      if (String(url).includes('get-session')) return Response.json(null);
      if (!String(url).endsWith('/browser')) return Response.json([]);
      const body = JSON.parse(String(init?.body)) as BrowseParams;
      requests.push(body);
      const matches = library.filter(
        ({ pack }) => (!body.packs || body.packs.includes(pack.id)) && (!body.tag || pack.id === 'tiles'),
      );
      const packs: Record<string, number> = {};
      for (const { pack } of matches) packs[pack.id] = (packs[pack.id] ?? 0) + 1;
      const listed = categories && !body.results;
      return Response.json({
        trail: [],
        categories:
          listed && matches.length
            ? [{ id: 'things', label: 'Things', count: matches.length, packs: 1, samples: [] }]
            : [],
        assets: listed || body.facetsOnly ? [] : matches.slice(0, body.limit),
        packs,
        tags: tabletop ? { 'use:tabletop': 1 } : {},
        nextCursor: null,
      });
    }),
  );
  return requests;
}

function browse(path: readonly string[]) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <AssetBrowser initialPath={path} />
    </QueryClientProvider>,
  );
}

const openSheet = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /^Filter/ }));
  return within(screen.getByRole('dialog', { name: 'Filter' }));
};

const ssi = ['visual', 'pixel', 'smallscaleint', 'characters'];

it('leaves the style out of a pack name on a phone only inside that style', async () => {
  serve([asset('sir', 'knights')]);
  const { unmount } = browse(ssi);
  const inside = within(await screen.findByRole('button', { name: 'Review sir' }));
  expect(inside.getByText('Knights')).toHaveAttribute('data-layout', 'sheet');
  expect(inside.getByText('SSI Knights')).toHaveAttribute('data-layout', 'rail');
  unmount();
  browse(['visual', 'pixel']);
  expect(
    within(await screen.findByRole('button', { name: 'Review sir' })).getByText('SSI Knights'),
  ).not.toHaveAttribute('data-layout');
});

it('narrows the assets and says how many are left', async () => {
  serve([asset('sir', 'knights'), asset('dame', 'knights'), asset('sand', 'tiles')]);
  browse(ssi);
  await screen.findByRole('button', { name: 'Review sand' });
  const sheet = await openSheet();
  expect(sheet.getByRole('checkbox', { name: 'Knights' })).toBeVisible();
  expect(sheet.getByRole('checkbox', { name: 'Desert Tileset' })).toBeVisible();
  fireEvent.click(sheet.getByRole('checkbox', { name: 'Knights' }));
  expect(screen.getByRole('button', { name: 'Review sand' })).toBeVisible();
  fireEvent.click(sheet.getByRole('button', { name: 'Apply filters' }));
  expect(await screen.findByText('2 assets')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Review sand' })).toBeNull();
  // The other packs stay on offer, with their own counts, while one is picked.
  const row = (await openSheet()).getByRole('checkbox', { name: 'Desert Tileset' }).closest('label')!;
  await waitFor(() => expect(row).toHaveTextContent('Desert Tileset1'));
});

it('counts every asset behind the category cards', async () => {
  serve([asset('sir', 'knights'), asset('dame', 'knights'), asset('sand', 'tiles')], { categories: true });
  browse(['visual', 'pixel']);
  await screen.findByRole('button', { name: 'Things, 3 assets' });
  const sheet = await openSheet();
  fireEvent.click(sheet.getByRole('checkbox', { name: 'SSI Knights' }));
  fireEvent.click(sheet.getByRole('button', { name: 'Apply filters' }));
  expect(await screen.findByRole('button', { name: 'Things, 2 assets' })).toBeVisible();
  expect(screen.getByText('2 assets')).toBeVisible();
});

it('pictures each pack from its own matches in the open category', async () => {
  const requests = serve([asset('sir', 'knights'), asset('dame', 'knights'), asset('squire', 'knights')]);
  browse(ssi);
  const sheet = await openSheet();
  const row = (await sheet.findByRole('checkbox', { name: 'Knights' })).closest('label')!;
  await waitFor(() =>
    expect([...row.querySelectorAll('img')].map((image) => image.getAttribute('src'))).toEqual([
      '/api/catalog/sir.webp',
      '/api/catalog/dame.webp',
    ]),
  );
  expect(requests).toContainEqual({
    path: ssi,
    packs: ['knights'],
    results: true,
    includeWaveforms: false,
    limit: 2,
  });
});

// A pack of two or more is two covers, one picture twice when it has one (Kevin, 2027-01-01, #5174).
it('stacks an album of two tracks as its cover twice', async () => {
  serve([asset('intro', 'album', 'music', 'cover'), asset('outro', 'album', 'music', 'cover')]);
  browse(['audio', 'music', 'chiptune']);
  const sheet = await openSheet();
  const row = sheet.getByRole('checkbox', { name: 'Chip Album' }).closest('label')!;
  await waitFor(() => expect(row.querySelectorAll('img')).toHaveLength(2));
  expect(new Set([...row.querySelectorAll('img')].map((img) => img.getAttribute('src'))).size).toBe(1);
});

it('applies tabletop assets beside the packs and explains an empty result', async () => {
  const requests = serve([asset('sir', 'knights'), asset('sand', 'tiles')], { tabletop: true });
  browse(ssi);
  await screen.findByRole('button', { name: 'Review sand' });
  const sheet = await openSheet();
  fireEvent.click(sheet.getByRole('checkbox', { name: 'Tabletop assets' }));
  fireEvent.click(sheet.getByRole('checkbox', { name: 'Knights' }));
  fireEvent.click(sheet.getByRole('button', { name: 'Apply filters' }));
  expect(await screen.findByText(/No assets match these packs/)).toBeVisible();
  expect(screen.getByText('0 assets')).toBeVisible();
  expect(screen.queryByText('No assets found.')).toBeNull();
  expect(requests).toContainEqual(expect.objectContaining({ packs: ['knights'], tag: 'use:tabletop' }));
  fireEvent.click(screen.getByRole('button', { name: 'Reset pack filter' }));
  expect(await screen.findByRole('button', { name: 'Review sand' })).toBeVisible();
});

// Kevin 2026-12-22: "make sure the filter and sorting capabilities work the same on mobile as on wide screen".
it('offers the same view choice below the pixel level on phones and in the rail', async () => {
  const requests = serve([asset('sir', 'knights')]);
  browse(ssi);
  await screen.findByRole('button', { name: 'Review sir' });
  const rail = screen.getByRole('complementary', { name: 'Asset filters' });
  // The board shows the choice in the page on its own level only (ABAllowlist); deeper, a phone has it in the filter.
  const views = () => screen.getAllByRole('group', { name: 'View' }).filter((group) => !rail.contains(group));
  expect(screen.getAllByRole('group', { name: 'View' })).toHaveLength(1);
  const sheet = await openSheet();
  expect(views()).toHaveLength(1);
  fireEvent.click(sheet.getByRole('button', { name: 'Side' }));
  await waitFor(() => expect(requests).toContainEqual(expect.objectContaining({ path: ssi, view: 'side' })));
  expect(within(rail).getByRole('button', { name: 'Side' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Filter, 1 selected', hidden: true })).toBeInTheDocument();
});

it('keeps the view choice in the page on the pixel level', async () => {
  serve([asset('sir', 'knights')], { categories: true });
  browse(['visual', 'pixel']);
  await screen.findByRole('button', { name: 'Things, 1 assets' });
  expect(screen.getAllByRole('group', { name: 'View' })).toHaveLength(2);
});

it('counts the open list only while several assets are being selected', async () => {
  serve([asset('sir', 'knights'), asset('sand', 'tiles')]);
  browse(ssi);
  await screen.findByRole('button', { name: 'Review sir' });
  expect(screen.queryByText('2 assets')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Select several' }));
  expect(screen.getByText('2 assets')).toBeVisible();
  expect(screen.getByLabelText('Select all')).toBeVisible();
});

it('still lists every pack, and the way back, once tabletop assets narrow the view to one', async () => {
  serve([asset('sir', 'knights'), asset('sand', 'tiles')], { tabletop: true });
  browse(ssi);
  await screen.findByRole('button', { name: 'Review sir' });
  const rail = within(screen.getByRole('complementary', { name: 'Asset filters' }));
  fireEvent.click(rail.getByRole('checkbox', { name: 'Tabletop assets' }));
  expect(await screen.findByText('1 asset')).toBeVisible();
  expect(await rail.findByRole('checkbox', { name: 'SSI Knights' })).toBeVisible();
  fireEvent.click(rail.getByRole('checkbox', { name: 'Tabletop assets' }));
  expect(await screen.findByRole('button', { name: 'Review sir' })).toBeVisible();
});
