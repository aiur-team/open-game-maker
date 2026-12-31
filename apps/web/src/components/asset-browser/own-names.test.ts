import { afterEach, expect, it, vi } from 'vitest';

import { browserPage, type BrowseParams } from './data';

/* A game can call an asset it offers by its own name (issue 4506). The catalogue does not know those names. */
const catalogue = [
  { id: 'jungle', title: 'Jungle waves drumampbass', pack: { id: 'loops' } },
  { id: 'battle-cry', title: 'Battle cry', pack: { id: 'loops' } },
  { id: 'impact', title: 'Impact soft medium', pack: { id: 'hits' } },
];
type Asked = Pick<BrowseParams, 'q' | 'allowed'> & { cursor?: string; names?: unknown };
const asked: Asked[] = [];

/** Answers as the server does: its own titles only, inside what is allowed. */
function serve() {
  asked.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Asked;
      asked.push(body);
      const { q = '', allowed } = body;
      const assets = catalogue.filter(
        ({ id, title, pack }) =>
          title.toLowerCase().includes(q.toLowerCase()) &&
          (!allowed ||
            (!allowed.excluded.includes(id) && (allowed.ids.includes(id) || allowed.packs.includes(pack.id)))),
      );
      const packs: Record<string, number> = {};
      for (const { pack } of assets) packs[pack.id] = (packs[pack.id] ?? 0) + 1;
      return Response.json({ trail: [], categories: [], packs, assets, nextCursor: null });
    }),
  );
}
afterEach(() => vi.unstubAllGlobals());

const names = { jungle: 'Battle 1', impact: 'Big clear' };
const allowed = { ids: ['jungle', 'battle-cry', 'impact'], packs: [], excluded: [] };
const titles = async (input: Partial<BrowseParams>, cursor?: string) =>
  (await browserPage({ path: [], results: true, allowed, names, ...input }, cursor)).assets.map(({ title }) => title);

it('shows the game’s names, and the catalogue’s for the rest', async () => {
  serve();
  expect(await titles({})).toEqual(['Battle 1', 'Battle cry', 'Big clear']);
  expect(asked).toHaveLength(1);
  // A server that does not know the field would refuse it.
  expect(asked[0]).not.toHaveProperty('names');
});

it('finds an asset by either name, once, and counts it', async () => {
  serve();
  expect(await titles({ q: 'jungle' })).toEqual(['Battle 1']);
  const page = await browserPage({ path: [], results: true, allowed, names, q: 'battle' });
  expect(page.assets.map(({ title }) => title)).toEqual(['Battle 1', 'Battle cry']);
  expect(page.packs).toEqual({ loops: 2 });
  const both = await browserPage({ path: [], allowed, names: { 'battle-cry': 'Battle 2' }, q: 'battle' });
  expect(both.assets.map(({ title }) => title)).toEqual(['Battle 2']);
  expect(both.packs).toEqual({ loops: 1 });
});

it('finds nothing by name that the game did not approve, and repeats nothing on the next page', async () => {
  serve();
  expect(await titles({ q: 'clear', allowed: { ids: ['jungle'], packs: ['loops'], excluded: [] } })).toEqual([]);
  expect(await titles({ q: 'clear', allowed: { ids: [], packs: ['hits'], excluded: [] } })).toEqual(['Big clear']);
  expect(await titles({ q: 'battle', allowed: undefined })).toEqual(['Battle 1', 'Battle cry']);
  expect(await titles({ q: 'battle' }, 'next')).toEqual(['Battle cry']);
});
