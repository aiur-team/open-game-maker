import { afterEach, expect, it, vi } from 'vitest';

import {
  defaultFontSelection,
  fetchFontAssets,
  filterFontGroups,
  groupFontAssets,
  resolveFontFace,
  type FontAsset,
} from './font-catalog';

afterEach(() => vi.unstubAllGlobals());

it('loads every page of usable owned font cards without inventing previews', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          assets: [
            { id: 'a', font: { family: 'A' }, rights: { uses: ['in-game'] }, previews: { source: '/a' } },
            { id: 'b', font: { family: 'B' }, rights: { uses: ['style-reference'] }, previews: { source: '/b' } },
          ],
          nextCursor: 'next token',
        }),
      ),
    )
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          assets: [
            { id: 'c', font: { family: 'C' }, rights: { uses: ['in-game'] }, previews: { source: '/c' } },
            { id: 'd', font: { family: 'D' }, rights: { uses: ['in-game'] }, previews: {} },
          ],
          nextCursor: null,
        }),
      ),
    );
  vi.stubGlobal('fetch', fetcher);

  const assets = await fetchFontAssets();
  expect(assets.map(({ id }) => id)).toEqual(['a', 'c']);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[0]![0]).toBe('/api/catalog/assets?kind=font&limit=100');
  expect(fetcher.mock.calls[1]![0]).toContain('cursor=next+token');
  expect(fetcher.mock.calls[0]![1]).toMatchObject({ credentials: 'include' });
});

it('reports an unavailable catalogue and rejects a repeated cursor', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response('', { status: 503 }));
  vi.stubGlobal('fetch', fetcher);
  await expect(fetchFontAssets()).rejects.toThrow('Font catalogue unavailable');
  fetcher.mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ assets: [], nextCursor: 'same' }))));
  await expect(fetchFontAssets()).rejects.toThrow('Font catalogue cursor repeated');
});

it('excludes generated fonts when the game disallows generated assets', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ assets: [], nextCursor: null })));
  vi.stubGlobal('fetch', fetcher);
  await fetchFontAssets(undefined, false);
  expect(fetcher.mock.calls[0]![0]).toContain('aiGenerated=false');
});

it('resolves a selected style only to a face that actually supports it', () => {
  const face = (id: string, weight: number, italic = false, range?: [number, number]) =>
    ({
      id,
      font: { family: 'Example', style: id, weight, italic, ...(range ? { weight_range: range } : {}) },
    }) as FontAsset;
  const faces = [face('regular', 400), face('bold', 700), face('italic', 400, true)];
  expect(resolveFontFace(faces, false, false)?.id).toBe('regular');
  expect(resolveFontFace(faces, true, false)?.id).toBe('bold');
  expect(resolveFontFace(faces, false, true)?.id).toBe('italic');
  expect(resolveFontFace(faces, true, true)).toBeUndefined();
  expect(resolveFontFace([face('variable', 400, false, [300, 800])], true, false)?.id).toBe('variable');
});

it('keeps faces from different packs separate and filters family, pack and measured categories', () => {
  const face = (id: string, pack: string, family: string, categories: string[]) =>
    ({ id, pack: { id: pack, title: pack }, font: { family, style: 'Regular', categories } }) as FontAsset;
  const groups = groupFontAssets([
    face('a', 'First', '{Atlas}', ['serif']),
    face('b', 'First', 'Atlas', ['display']),
    face('c', 'Second', 'Atlas', ['pixel']),
  ]);
  expect(groups).toHaveLength(2);
  expect(groups.map(({ family }) => family)).toEqual(['Atlas', 'Atlas']);
  expect(groups.find(({ pack }) => pack.id === 'First')?.faces.map(({ id }) => id)).toEqual(['a', 'b']);
  expect(filterFontGroups(groups, 'second', 'pixel').map(({ pack }) => pack.id)).toEqual(['Second']);
  expect(filterFontGroups(groups, 'atlas', 'serif').map(({ pack }) => pack.id)).toEqual(['First']);
  expect(filterFontGroups(groups, 'missing', undefined)).toEqual([]);
});

it('orders each picker as the boards do, with name matches first in search', () => {
  const face = (family: string) =>
    ({
      id: family,
      pack: family === 'Abel' ? { id: 'g', title: 'Google Fonts' } : { id: 'm', title: 'Medieval' },
      font: { family, style: 'Regular', categories: [family === 'Abel' ? 'sans' : 'serif'] },
    }) as FontAsset;
  const groups = groupFontAssets(
    ['Abel', 'Alegreya', 'Cinzel', 'Grenze Gotisch', 'MedievalSharp', 'Nunito', 'Pirata One', 'Spectral', 'Zilla'].map(
      face,
    ),
  );
  const names = (query: string, category: string | undefined, slot: 'title' | 'gameText') =>
    filterFontGroups(groups, query, category, slot).map(({ family }) => family);
  expect(names('', undefined, 'title')).toEqual([
    'Cinzel',
    'Pirata One',
    'MedievalSharp',
    'Grenze Gotisch',
    'Abel',
    'Alegreya',
    'Nunito',
    'Spectral',
    'Zilla',
  ]);
  expect(names('', 'serif', 'gameText')).toEqual([
    'Alegreya',
    'Spectral',
    'Nunito',
    'Cinzel',
    'Grenze Gotisch',
    'MedievalSharp',
    'Pirata One',
    'Zilla',
  ]);
  expect(names('medi', undefined, 'title')).toEqual([
    'MedievalSharp',
    'Grenze Gotisch',
    'Pirata One',
    'Alegreya',
    'Cinzel',
    'Nunito',
    'Spectral',
    'Zilla',
  ]);
});

it('keeps a font choice within its owned pack and refuses unavailable styles', async () => {
  const { selectFontGroup, changeFontStyle } = await import('./font-catalog');
  const face = (id: string, weight: number, italic = false) =>
    ({ id, pack: { id: 'one', title: 'One' }, font: { family: 'Atlas', style: id, weight, italic } }) as FontAsset;
  const group = groupFontAssets([face('regular', 400), face('bold', 700), face('italic', 400, true)])[0]!;
  const selected = selectFontGroup(group);
  expect(selected).toEqual({ assetId: 'regular', bold: false, italic: false });
  expect(changeFontStyle(group, selected!, { bold: true })).toEqual({ assetId: 'bold', bold: true, italic: false });
  expect(changeFontStyle(group, selected!, { italic: true })).toEqual({ assetId: 'italic', bold: false, italic: true });
  expect(changeFontStyle(group, selected!, { bold: true, italic: true })).toBeUndefined();
  expect(changeFontStyle(group, { ...selected!, assetId: 'another-pack' }, { bold: true })).toBeUndefined();
  const boldOnly = groupFontAssets([face('bold-only', 700)])[0]!;
  expect(selectFontGroup(boldOnly)).toEqual({ assetId: 'bold-only', bold: true, italic: false });
  expect(changeFontStyle(boldOnly, selectFontGroup(boldOnly)!, { bold: false })).toBeUndefined();
});

it('defaults to the board families, and to other families only once the catalogue is complete', () => {
  const face = (id: string, family: string, category: string) =>
    ({
      id,
      pack: { id: 'p', title: 'p' },
      font: { family, style: 'Regular', weight: 400, categories: [category] },
    }) as FontAsset;
  const partial = groupFontAssets([face('a', 'Abel', 'sans'), face('s', 'Spectral', 'serif')]);
  expect(defaultFontSelection(partial, 'title', false)).toBeUndefined();
  expect(defaultFontSelection(partial, 'title', true)?.assetId).toBe('a');
  expect(defaultFontSelection(partial, 'gameText', true)?.assetId).toBe('s');
  const full = groupFontAssets([
    ...partial.flatMap((g) => g.faces),
    face('c', 'Cinzel', 'display'),
    face('g', 'Alegreya', 'serif'),
  ]);
  expect(defaultFontSelection(full, 'title', false)?.assetId).toBe('c');
  expect(defaultFontSelection(full, 'gameText', false)?.assetId).toBe('g');
});
