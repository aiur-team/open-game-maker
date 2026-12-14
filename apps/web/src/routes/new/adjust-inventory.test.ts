import { afterEach, expect, it, vi } from 'vitest';
import type { AdjustAsset } from './adjust-catalog';
import { loadAdjustInventory } from './adjust-inventory';
import { emptyAdjustSelection, toggleAdjustChoice } from './adjust-selection';

afterEach(() => vi.unstubAllGlobals());

const styles = [
  {
    id: 'set',
    label: 'Set',
    familyId: 'iso',
    views: [],
    packs: [{ id: 'p', name: 'Pack', thumbnailUrl: null, aiGenerated: false }],
  },
  {
    id: 'also',
    label: 'Also',
    familyId: 'iso',
    views: [],
    packs: [{ id: 'p', name: 'Pack', thumbnailUrl: null, aiGenerated: false }],
  },
];
const asset = (id: string, pack = 'p'): AdjustAsset => ({
  id,
  title: id,
  kind: 'sprite',
  pack: { id: pack, title: pack },
  license: 'CC0',
  rights: { uses: ['in-game'], attribution: null },
  aiGenerated: false,
  previews: {},
  usedIn: [],
});

it('expands chosen packs across all kinds and looks up individually selected assets', async () => {
  let selection = toggleAdjustChoice(emptyAdjustSelection(), 'set', 'set', 'want');
  selection = toggleAdjustChoice(selection, 'asset', 'direct', 'want');
  const iterate = vi.fn(async function* () {
    yield asset('grouped');
  });
  const get = vi.fn().mockResolvedValue(asset('direct', 'outside'));
  expect(await loadAdjustInventory(selection, styles, false, { sources: { iterate, asset: get } })).toEqual([
    { id: 'grouped', packId: 'p', setIds: ['set', 'also'], kind: 'sprite', title: 'grouped', usedInCount: 0 },
    { id: 'direct', packId: 'outside', setIds: [], kind: 'sprite', title: 'direct', usedInCount: 0 },
  ]);
  expect(iterate).toHaveBeenCalledWith({ pack: 'p', allowAiGenerated: false }, undefined);
  expect(get).toHaveBeenCalledWith('direct', undefined);
});

it('keeps an explicit removal even when its asset no longer exists in the catalogue', async () => {
  const selection = toggleAdjustChoice(emptyAdjustSelection(), 'asset', 'gone', 'avoid');
  const sources = { iterate: vi.fn(async function* () {}), asset: vi.fn().mockRejectedValue(new Error('missing')) };
  expect(await loadAdjustInventory(selection, styles, false, { sources })).toEqual([
    { id: 'gone', packId: '', setIds: [] },
  ]);
  expect(sources.asset).not.toHaveBeenCalled();
});

it('validates a large album choice through rights-filtered tile pages and checks a missing track by ID', async () => {
  const ids = Array.from({ length: 101 }, (_, index) => `track-${index}`);
  const selection = {
    ...emptyAdjustSelection(),
    asset: Object.fromEntries(ids.map((id) => [id, 'want' as const])),
  };
  const assetPacks = new Map(ids.map((id) => [id, 'album']));
  const fetcher = vi.fn(async (request: string) => {
    const url = new URL(request, 'https://example.invalid');
    if (url.pathname.endsWith('/assets'))
      return Response.json({
        assets: ids.slice(0, -1).map((id) => ({ ...asset(id, 'album'), kind: 'music' })),
        nextCursor: null,
      });
    return Response.json({ ...asset('track-100', 'album'), rights: { uses: [], attribution: null } });
  });
  vi.stubGlobal('fetch', fetcher);
  await expect(loadAdjustInventory(selection, styles, false, { assetPacks })).rejects.toThrow('cannot be used');
  expect(fetcher.mock.calls).toEqual([
    ['/api/catalog/assets?use=in-game&limit=100&pack=album&aiGenerated=false&view=tile', expect.anything()],
    ['/api/catalog/assets/track-100', expect.anything()],
  ]);
});

it('fails instead of silently saving an unavailable set or disallowed asset', async () => {
  const missing = toggleAdjustChoice(emptyAdjustSelection(), 'set', 'missing', 'want');
  const sources = { iterate: vi.fn(async function* () {}), asset: vi.fn() };
  await expect(loadAdjustInventory(missing, styles, false, { sources })).rejects.toThrow('set is unavailable');
  const direct = toggleAdjustChoice(emptyAdjustSelection(), 'asset', 'x', 'want');
  sources.asset.mockResolvedValue({ ...asset('x'), rights: { uses: [], attribution: null } });
  await expect(loadAdjustInventory(direct, styles, false, { sources })).rejects.toThrow('cannot be used');
});

it('does not enumerate the lazy atlas for a group choice', async () => {
  const atlas = 'angais-pixel-art-atlas';
  const selection = toggleAdjustChoice(emptyAdjustSelection(), 'pack', atlas, 'want');
  const atlasStyles = [
    { ...styles[0]!, packs: [{ id: atlas, name: 'Atlas', thumbnailUrl: null, aiGenerated: false }] },
  ];
  const sources = { iterate: vi.fn(async function* () {}), asset: vi.fn() };
  expect(await loadAdjustInventory(selection, atlasStyles, true, { sources })).toEqual([]);
  expect(sources.iterate).not.toHaveBeenCalled();
});

it('keeps an atlas exclusion when the sprite is no longer eligible', async () => {
  const atlas = 'angais-pixel-art-atlas';
  const id = `t1:${atlas}/sprites/1@1.4m`;
  let selection = toggleAdjustChoice(emptyAdjustSelection(), 'pack', atlas, 'want');
  selection = toggleAdjustChoice(selection, 'asset', id, 'avoid');
  const atlasStyles = [{ ...styles[0]!, packs: [{ id: atlas, name: 'Atlas', thumbnailUrl: null, aiGenerated: true }] }];
  const sources = {
    iterate: vi.fn(async function* () {}),
    asset: vi.fn().mockResolvedValue({ ...asset(id, atlas), rights: { uses: [], attribution: null } }),
  };
  expect(await loadAdjustInventory(selection, atlasStyles, true, { sources })).toEqual([
    { id, packId: '', setIds: [] },
  ]);
});
