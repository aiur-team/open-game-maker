import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import type { AssetBrowserItem } from '../glass/asset-browser/types';
import { AssetBrowser } from './AssetBrowser';
import type { BrowseParams } from './data';
import { resetLocalReviewDrafts } from './local-reviews';
import { packAssets, press, selectionBar } from './new-game-browser.testing';

/*
 * Kevin 2026-12-25 (#4048): "Ensure bulk select works between and across categories and subcategories." A whole category,
 * a subcategory, an album and single assets are one selection, wherever each was checked.
 */
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: null }) }));
afterEach(() => {
  cleanup();
  resetLocalReviewDrafts();
  vi.unstubAllGlobals();
});

type Placed = ReturnType<typeof packAssets>[number] & { path: string[] };
const place = (path: string[], assets: ReturnType<typeof packAssets>): Placed[] =>
  assets.map((asset) => ({ ...asset, path }));
const node = (id: string) => ({ id, label: id.charAt(0).toUpperCase() + id.slice(1) });
const tally = (keys: string[]) => {
  const counts: Record<string, number> = {};
  for (const key of keys) counts[key] = (counts[key] ?? 0) + 1;
  return counts;
};

/** Every asset has one path, and a category lists its children until it has none, as on the server. */
function stubTree(
  assets: readonly Placed[],
  hold?: (body: BrowseParams) => Promise<void> | undefined,
  /** Whether the game takes the request with this number. */
  takes: (request: number) => boolean = () => true,
) {
  const pages: BrowseParams[] = [];
  const saved: { path: string; body: { ids: string[]; note?: string } }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/assets/allowlist') && !init?.body) return Response.json({ assets: [], dislikes: [] });
      if (url.endsWith('/packs')) return Response.json({ packs: [] });
      if (!init?.body) return Response.json([]);
      if (!url.endsWith('/browser')) {
        saved.push({ path: url, body: JSON.parse(String(init.body)) });
        return takes(saved.length) ? Response.json({ ok: true }) : new Response(null, { status: 502 });
      }
      const body = JSON.parse(String(init.body)) as BrowseParams & { cursor?: string };
      pages.push(body);
      await hold?.(body);
      const { path, packs, allowed, q, limit, results, facetsOnly } = body;
      const matches = assets.filter(
        (asset) =>
          path.every((id, index) => asset.path[index] === id) &&
          (packs?.includes(asset.pack.id) ?? true) &&
          (!allowed || allowed.ids.includes(asset.id)) &&
          asset.title.toLowerCase().includes(q?.toLowerCase() ?? ''),
      );
      const children = tally(matches.flatMap((asset) => asset.path[path.length] ?? []));
      const categories =
        results || facetsOnly
          ? []
          : Object.entries(children).map(([id, count]) => ({ ...node(id), count, packs: 1, samples: [] }));
      const start = Number(body.cursor ?? 0);
      const end = start + (limit ?? 48);
      const listed = !facetsOnly && !categories.length;
      return Response.json({
        generation: 'one',
        trail: path.map(node),
        categories,
        packs: limit || body.cursor ? {} : tally(matches.map(({ pack }) => pack.id)),
        assets: listed ? matches.slice(start, end) : [],
        nextCursor: listed && end < matches.length ? String(end) : null,
      });
    }),
  );
  return { pages, saved };
}

const heroes = place(['visual', 'pixel', 'heroes'], packAssets('Knight', 'sprite', 60));
const trees = place(['visual', 'pixel', 'trees'], packAssets('Tree', 'sprite', 3));
const rocks = place(['visual', 'hd', 'rocks'], packAssets('Rock', 'sprite', 2));
const library = [...heroes, ...trees, ...rocks];

function open(props: Partial<ComponentProps<typeof AssetBrowser>> = {}, path = ['visual', 'pixel']) {
  const onAttach = vi.fn<(items: readonly AssetBrowserItem[]) => void>();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AssetBrowser initialPath={path} reviewDraftKey="draft" onAttach={onAttach} {...props} />
    </QueryClientProvider>,
  );
  const attached = () => onAttach.mock.calls.flatMap(([items]) => items.map(({ id }) => id));
  return { onAttach, attached };
}
const box = (name: string) => screen.findByRole('checkbox', { name }, { timeout: 5000 });
const state = (name: string, checked: string) =>
  waitFor(async () => expect(await box(name)).toHaveAttribute('aria-checked', checked), { timeout: 5000 });
const count = (number: number) =>
  waitFor(() => expect(selectionBar().getByText(String(number))).toBeVisible(), { timeout: 5000 });
const goTo = async (crumb: string) =>
  fireEvent.click(
    await within(screen.getByRole('navigation', { name: 'Breadcrumbs' })).findByRole('button', { name: crumb }),
  );
const slow = { timeout: 30_000 };

it('attaches a category, one asset of another and one of a third together, each asset once', slow, async () => {
  stubTree(library);
  const { attached } = open();
  await press('Select several');
  await press('Select all of Heroes');
  await count(60);
  await state('Select all of Heroes', 'true');
  await state('Select all of Trees', 'false');

  await press('Trees, 3 assets');
  await press('Select Tree 2');
  await count(61);
  await goTo('Visual');
  await state('Select all of Pixel', 'mixed');
  await press('HD, 2 assets');
  await press('Rocks, 2 assets');
  await press('Select Rock 1');
  await count(62);

  await press('Attach to chat');
  await waitFor(() => expect(attached()).toHaveLength(62));
  expect(new Set(attached())).toEqual(new Set([...heroes.map(({ id }) => id), 'tree-2', 'rock-1']));
});

it('shows every asset of a checked category as checked, and keeps the rest when one is unchecked', slow, async () => {
  stubTree(library);
  open();
  await press('Select several');
  await press('Select all of Heroes');
  await count(60);
  await press('Heroes, 60 assets');
  await state('Select Knight 48', 'true');
  await state('Select all of Heroes', 'true');
  expect(screen.queryByRole('checkbox', { name: /^Select Knight/, checked: false })).toBeNull();
  await press('Load more');
  await state('Select Knight 60', 'true');

  await press('Select Knight 3');
  await count(59);
  await state('Select all of Heroes', 'mixed');
  await goTo('Pixel');
  await state('Select all of Heroes', 'mixed');
  // The rest of it, and not one of them twice.
  await press('Select all of Heroes');
  await count(60);
  await press('Select all of Heroes');
  await waitFor(() => expect(screen.queryByRole('group', { name: 'Asset selection' })).toBeNull());
});

it('counts an asset once when it was checked before the category that holds it', slow, async () => {
  stubTree(library);
  open({}, ['visual', 'pixel', 'trees']);
  await press('Select several');
  await press('Select Tree 1');
  await goTo('Visual');
  await state('Select all of Pixel', 'mixed');
  await press('Pixel, 63 assets');
  await press('Select all of Trees');
  await count(3);
  await state('Select all of Trees', 'true');
  await press('Select all of Heroes');
  await count(63);
  await goTo('Visual');
  await state('Select all of Pixel', 'true');
  await press('Select all of Pixel');
  await waitFor(() => expect(screen.queryByRole('group', { name: 'Asset selection' })).toBeNull());
});

it('finds the category of what a search selected, and lets go of only that', slow, async () => {
  stubTree(library);
  open();
  await press('Select several');
  await press('Search');
  const field = screen.getByRole('textbox', { name: /^Search/ });
  fireEvent.change(field, { target: { value: 'tree' } });
  await press('Select all of Pixel');
  await count(3);
  fireEvent.change(field, { target: { value: 'knight' } });
  await press('Select Knight 7');
  await count(4);
  fireEvent.change(field, { target: { value: '' } });
  await state('Select all of Trees', 'true');
  await state('Select all of Heroes', 'mixed');
  await press('Select all of Trees');
  await count(1);
  await state('Select all of Trees', 'false');
  await press('Sort: pack order');
  await state('Select all of Heroes', 'mixed');
});

it('keeps loading a checked category while the creator goes elsewhere, and attaches no part of it', slow, async () => {
  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  stubTree(library, ({ limit }) => (limit ? arrived : undefined));
  const { attached } = open({}, ['visual', 'pixel']);
  await press('Select several');
  await press('Trees, 3 assets');
  await press('Select Tree 1');
  await goTo('Pixel');
  await press('Select all of Heroes');
  expect(await box('Select all of Heroes')).toHaveAttribute('aria-busy', 'true');
  expect(selectionBar().getByRole('button', { name: 'Attach to chat' })).toBeDisabled();
  await goTo('Visual');
  await press('HD, 2 assets');
  expect(selectionBar().getByText('1')).toBeVisible();
  arrive();
  await count(61);
  await press('Attach to chat');
  await waitFor(() => expect(attached()).toHaveLength(61));
});

const crowd = place(['visual', 'pixel', 'crowd'], packAssets('Peasant', 'sprite', 101));
const game = { surface: 'allowlist', game: { id: 'game', name: 'Sample' }, initialScope: 'all' } as const;

it('selects a category that is too large to list as one thing, together with others', slow, async () => {
  stubTree([...crowd, ...trees, ...rocks]);
  const { onAttach } = open();
  await press('Select several');
  await press('Select all of Trees');
  await press('Select all of Crowd');
  await count(104);
  await state('Select all of Crowd', 'true');
  await press('Crowd, 101 assets');
  await state('Select Peasant 48', 'true');
  await state('Select all of Crowd', 'true');
  await goTo('Visual');
  await state('Select all of Pixel', 'true');
  await press('HD, 2 assets');
  await press('Rocks, 2 assets');
  await press('Select Rock 1');
  await count(105);

  await press('Thumbs down on the selection');
  await press('Apply to the selection');
  await press('Send 5 reviews to the agent');
  await waitFor(() => expect(onAttach).toHaveBeenCalledOnce());
  const sent = onAttach.mock.calls[0]![0].map(({ id, categoryPath, review }) => [id, categoryPath?.join('/'), review]);
  expect(sent).toHaveLength(5);
  expect(sent).toEqual(
    expect.arrayContaining([
      ['category:visual/pixel/crowd', 'visual/pixel/crowd', 'avoid'],
      ...['tree-1', 'tree-2', 'tree-3', 'rock-1'].map((id) => [id, undefined, 'avoid']),
    ]),
  );
});

it('takes in what was checked inside a large category, so nothing counts twice', slow, async () => {
  stubTree([...crowd, ...trees]);
  const { attached } = open({}, ['visual', 'pixel', 'crowd']);
  await press('Select several');
  await press('Select Peasant 5');
  await goTo('Pixel');
  await press('Select all of Trees');
  await state('Select all of Crowd', 'mixed');
  await count(4);
  await press('Select all of Crowd');
  await count(104);
  await press('Attach to chat');
  await waitFor(() => expect(attached()).toHaveLength(4));
  expect(new Set(attached())).toEqual(new Set(['tree-1', 'tree-2', 'tree-3', 'category:visual/pixel/crowd']));
});

it('lets go of a whole large category when one asset in it is unchecked, and says why', slow, async () => {
  stubTree([...crowd, ...trees]);
  open();
  await press('Select several');
  await press('Select all of Trees');
  await press('Select all of Crowd');
  await press('Crowd, 101 assets');
  await press('Select Peasant 7');
  expect(await screen.findByText('Select up to 100 assets at a time')).toBeVisible();
  await count(3);
  await state('Select Peasant 7', 'false');
  await state('Select Peasant 8', 'false');
  await goTo('Pixel');
  await state('Select all of Crowd', 'false');
  await state('Select all of Trees', 'true');
});

it('knows in a search what a large category already holds', slow, async () => {
  stubTree([...crowd, ...trees]);
  open();
  await press('Select several');
  await press('Select all of Crowd');
  await count(101);
  await press('Search');
  const field = screen.getByRole('textbox', { name: /^Search/ });
  // Peasant 2, 12, 20 to 29 and so on, with one tree.
  fireEvent.change(field, { target: { value: '2' } });
  await state('Select Peasant 12', 'true');
  await state('Select Tree 2', 'false');
  await state('Select all of Pixel', 'mixed');
  await press('Select all of Pixel');
  await count(102);
  await state('Select all of Pixel', 'true');
  fireEvent.change(field, { target: { value: 'tree' } });
  await state('Select Tree 2', 'true');
  await state('Select all of Pixel', 'mixed');
});

it('saves a selection of 240 assets to the game in batches of 100, in order and once each', slow, async () => {
  const many = place(['visual', 'pixel', 'many'], packAssets('Villager', 'sprite', 237));
  const { saved } = stubTree([...many, ...trees]);
  open({ ...game, onAttach: undefined });
  await press('Select several');
  await press('Select all of Many');
  await press('Select all of Trees');
  await count(240);
  await press('Thumbs up on the selection');
  await press('Apply to the selection');
  await waitFor(() => expect(screen.queryByRole('group', { name: 'Asset selection' })).toBeNull());
  expect(saved.map(({ body }) => body.ids.length)).toEqual([100, 100, 40]);
  expect(saved.flatMap(({ body }) => body.ids)).toEqual([...many, ...trees].map(({ id }) => id));
});

it('keeps exactly what a failed batch left unsent, and sends only that the next time', slow, async () => {
  const many = place(['visual', 'pixel', 'many'], packAssets('Villager', 'sprite', 240));
  const { saved } = stubTree([...many, ...trees], undefined, (request) => request !== 2);
  open({ ...game, onAttach: undefined });
  await press('Select several');
  await press('Select all of Many');
  await count(240);
  await press('Thumbs down on the selection');
  await press('Apply to the selection');
  expect(await screen.findByText('Could not save reviews. Try again.')).toBeVisible();
  await count(140);
  await state('Select all of Many, thumbs down', 'mixed');
  await press('Many, 240 assets');
  await press('Load more');
  await press('Load more');
  await state('Select Villager 100, thumbs down', 'false');
  await state('Select Villager 101, thumbs down', 'true');

  await press('Apply to the selection');
  await waitFor(() => expect(screen.queryByRole('group', { name: 'Asset selection' })).toBeNull());
  expect(saved.map(({ body }) => body.ids.length)).toEqual([100, 100, 100, 40]);
  expect(saved.slice(2).flatMap(({ body }) => body.ids)).toEqual(many.slice(100).map(({ id }) => id));
});

it.each([
  ['a game’s own list', 501, 500, { ...game }],
  ['a slot of the game', 101, 100, { ...game, surface: 'picks', pick: { label: 'Add to Floors' } }],
] as const)('says so instead of checking a part, where %s takes no more', slow, async (_, size, limit, props) => {
  stubTree([...place(['visual', 'pixel', 'crowd'], packAssets('Peasant', 'sprite', size)), ...trees]);
  open({ ...props, onAttach: undefined });
  if (screen.getByRole('button', { name: 'Select several' }).getAttribute('aria-pressed') === 'false')
    await press('Select several');
  await press('Select all of Crowd');
  expect(await screen.findByText(`Select up to ${limit} assets at a time`)).toBeVisible();
  expect(screen.queryByRole('group', { name: 'Asset selection' })).toBeNull();
});

it('saves one thumb and one note for a selection from three categories, once per asset', slow, async () => {
  const { saved } = stubTree(library);
  open({ surface: 'allowlist', game: { id: 'game', name: 'Sample' }, initialScope: 'all', onAttach: undefined });
  await press('Select several');
  await press('Trees, 3 assets');
  await press('Select Tree 1');
  await goTo('Pixel');
  await press('Select all of Trees');
  await count(3);
  await press('Heroes, 60 assets');
  await press('Select Knight 9');
  await count(4);
  await press('Add a note to the selection');
  const review = within(screen.getByRole('dialog', { name: '4 selected' }));
  fireEvent.click(review.getByRole('button', { name: 'Thumbs down' }));
  fireEvent.change(review.getByRole('textbox', { name: 'Note' }), { target: { value: 'Too dark' } });
  fireEvent.click(review.getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]!.path).toContain('/dislikes');
  expect(saved[0]!.body.note).toBe('Too dark');
  expect([...saved[0]!.body.ids].sort()).toEqual(['knight-9', 'tree-1', 'tree-2', 'tree-3']);
});

it('rates every asset of a category from its own button where only the game keeps ratings', slow, async () => {
  const { saved } = stubTree(library);
  open({ surface: 'allowlist', game: { id: 'game', name: 'Sample' }, initialScope: 'all', onAttach: undefined });
  await press('Review Heroes');
  const review = within(screen.getByRole('dialog', { name: 'Heroes' }));
  fireEvent.click(review.getByRole('button', { name: 'Thumbs up' }));
  fireEvent.click(review.getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(saved).toHaveLength(1));
  expect(saved[0]!.body.ids).toHaveLength(60);
});

it('checks albums together with other categories, and goes into an album from its picture', slow, async () => {
  stubTree([
    ...place(['audio', 'music', 'chiptune', 'chip'], packAssets('Chip', 'music', 2)),
    ...place(['audio', 'music', 'chiptune', 'beats'], packAssets('Beats', 'music', 60)),
    ...place(['audio', 'music', 'jazz', 'sax'], packAssets('Sax', 'music', 2)),
  ]);
  open({}, ['audio', 'music']);
  await press('Select several');
  await press('Select all of Jazz');
  await count(2);
  await press('Chiptune, 62 assets');
  await press('Select all of Beats');
  await count(62);
  await state('Select all of Chiptune', 'mixed');
  fireEvent.click(screen.getByRole('button', { name: 'Chip, 2 tracks' }));
  await press('Select Chip 1');
  await count(63);
  await state('Select all of Chip', 'mixed');
  await goTo('Music');
  await state('Select all of Jazz', 'true');
  await state('Select all of Chiptune', 'mixed');
  await press('Jazz, 2 assets');
  await state('Select all of Sax', 'true');
});

it('empties the selection when bulk selection is turned off', slow, async () => {
  stubTree(library);
  open();
  await press('Select several');
  await press('Select all of Trees');
  await count(3);
  await press('Heroes, 60 assets');
  await press('Select several');
  expect(screen.queryByRole('group', { name: 'Asset selection' })).toBeNull();
  expect(screen.queryByRole('checkbox', { name: /^Select/ })).toBeNull();
  expect(screen.queryByText('Select all')).toBeNull();
  expect(screen.getByRole('button', { name: 'Select several' })).toHaveAttribute('aria-pressed', 'false');
});
