import { expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api/client';
import { emptyAdjustSaveState, saveAdjustSelection } from './adjust-save';
import { emptyAdjustSelection, toggleAdjustChoice } from './adjust-selection';

it('saves explicit choices in bounded idempotent batches and leaves neutral assets alone', async () => {
  let selection = emptyAdjustSelection();
  selection = toggleAdjustChoice(selection, 'pack', 'wanted', 'want');
  selection = toggleAdjustChoice(selection, 'asset', 'excluded', 'avoid');
  const inventory = [
    ...Array.from({ length: 101 }, (_, i) => ({ id: `asset-${i}`, packId: 'wanted', setIds: [] })),
    { id: 'excluded', packId: 'wanted', setIds: [] },
    { id: 'neutral', packId: 'other', setIds: [] },
  ];
  const request = vi.fn().mockResolvedValue({ assets: [] });
  await saveAdjustSelection('g/1', selection, inventory, request);
  expect(request).toHaveBeenCalledTimes(4);
  expect(request.mock.calls[1]).toEqual([
    '/games/g%2F1/assets/allowlist',
    { method: 'DELETE', json: { ids: ['excluded'] } },
  ]);
  expect(request.mock.calls[2]?.[1].json.ids).toHaveLength(100);
  expect(request.mock.calls[3]?.[1].json.ids).toHaveLength(1);
  expect(JSON.stringify(request.mock.calls)).not.toContain('neutral');
});

it('propagates a failed batch so the user can retry before finishing', async () => {
  const selection = toggleAdjustChoice(emptyAdjustSelection(), 'asset', 'one', 'want');
  const request = vi.fn().mockResolvedValueOnce({ assets: [] }).mockRejectedValue(new Error('offline'));
  await expect(saveAdjustSelection('g', selection, [{ id: 'one', packId: 'p', setIds: [] }], request)).rejects.toThrow(
    'offline',
  );
});

it('removes previously applied wizard selections when a later retry clears them', async () => {
  const selection = toggleAdjustChoice(emptyAdjustSelection(), 'asset', 'one', 'want');
  const request = vi.fn().mockResolvedValue({ assets: [] });
  const managed = emptyAdjustSaveState();
  const inventory = [{ id: 'one', packId: 'p', setIds: [] }];
  await saveAdjustSelection('g', selection, inventory, request, managed);
  await saveAdjustSelection('g', emptyAdjustSelection(), [], request, managed);
  expect(request).toHaveBeenLastCalledWith('/games/g/assets/allowlist', { method: 'DELETE', json: { ids: ['one'] } });
  expect(managed.added.size).toBe(0);
});

it('restores a pre-existing asset if a later retry clears an avoid choice', async () => {
  const selection = toggleAdjustChoice(emptyAdjustSelection(), 'asset', 'one', 'avoid');
  const request = vi.fn().mockResolvedValue({ assets: [{ id: 'one' }] });
  const state = emptyAdjustSaveState();
  const inventory = [{ id: 'one', packId: 'p', setIds: [] }];
  await saveAdjustSelection('g', selection, inventory, request, state);
  await saveAdjustSelection('g', emptyAdjustSelection(), [], request, state);
  expect(request).toHaveBeenLastCalledWith('/games/g/assets/allowlist', { method: 'POST', json: { ids: ['one'] } });
  expect(state.removed.size).toBe(0);
});

it('reconciles a committed write whose response was lost before choices change', async () => {
  const selection = toggleAdjustChoice(emptyAdjustSelection(), 'asset', 'one', 'want');
  const state = emptyAdjustSaveState();
  const request = vi
    .fn()
    .mockResolvedValueOnce({ assets: [] })
    .mockRejectedValueOnce(new Error('response lost'))
    .mockResolvedValueOnce({ assets: [{ id: 'one' }] })
    .mockResolvedValueOnce({});
  await expect(
    saveAdjustSelection('g', selection, [{ id: 'one', packId: 'p', setIds: [] }], request, state),
  ).rejects.toThrow('response lost');
  await saveAdjustSelection('g', emptyAdjustSelection(), [], request, state);
  expect(request).toHaveBeenLastCalledWith('/games/g/assets/allowlist', { method: 'DELETE', json: { ids: ['one'] } });
});

it('saves an atlas pack and a specific exclusion without enumerating sprites', async () => {
  const atlas = 'angais-pixel-art-atlas';
  const sprite = `t1:${atlas}/sprites/1@1.4m`;
  const styles = [
    {
      id: 'set',
      label: 'Set',
      familyId: 'f',
      views: [],
      packs: [{ id: atlas, name: 'Atlas', thumbnailUrl: null, aiGenerated: true }],
    },
  ];
  let selection = toggleAdjustChoice(emptyAdjustSelection(), 'set', 'set', 'want');
  selection = toggleAdjustChoice(selection, 'asset', sprite, 'avoid');
  const request = vi.fn().mockResolvedValue({ assets: [], packRules: { packs: [], excluded: [] } });
  await saveAdjustSelection(
    'g',
    selection,
    [{ id: sprite, packId: atlas, setIds: ['set'] }],
    request,
    emptyAdjustSaveState(),
    styles,
  );
  expect(request).toHaveBeenCalledWith('/games/g/assets/allowlist/rules', {
    method: 'PATCH',
    json: { packAdditions: [atlas], packRemovals: [], exclusions: [sprite], restore: [] },
  });
});

it('reconciles an unacknowledged atlas rule after the choice is cleared', async () => {
  const atlas = 'angais-pixel-art-atlas';
  const styles = [
    {
      id: 'set',
      label: 'Set',
      familyId: 'f',
      views: [],
      packs: [{ id: atlas, name: 'Atlas', thumbnailUrl: null, aiGenerated: true }],
    },
  ];
  const selection = toggleAdjustChoice(emptyAdjustSelection(), 'pack', atlas, 'want');
  const state = emptyAdjustSaveState();
  const request = vi
    .fn()
    .mockResolvedValueOnce({ assets: [], packRules: { packs: [], excluded: [] } })
    .mockRejectedValueOnce(new Error('response lost'))
    .mockResolvedValueOnce({ assets: [], packRules: { packs: [{ id: atlas }], excluded: [] } })
    .mockResolvedValueOnce({});
  await expect(saveAdjustSelection('g', selection, [], request, state, styles)).rejects.toThrow('response lost');
  await saveAdjustSelection('g', emptyAdjustSelection(), [], request, state, styles);
  expect(request).toHaveBeenLastCalledWith('/games/g/assets/allowlist/rules', {
    method: 'PATCH',
    json: { packAdditions: [], packRemovals: [atlas], exclusions: [], restore: [] },
  });
});

it('removes existing atlas assets for an avoided pack while retaining explicit wants', async () => {
  const atlas = 'angais-pixel-art-atlas';
  const one = `t1:${atlas}/sprites/1@1.4m`;
  const two = `t1:${atlas}/sprites/2@1.4m`;
  const styles = [
    {
      id: 'set',
      label: 'Set',
      familyId: 'f',
      views: [],
      packs: [{ id: atlas, name: 'Atlas', thumbnailUrl: null, aiGenerated: true }],
    },
  ];
  let selection = toggleAdjustChoice(emptyAdjustSelection(), 'pack', atlas, 'avoid');
  selection = toggleAdjustChoice(selection, 'asset', two, 'want');
  const request = vi
    .fn()
    .mockResolvedValue({ assets: [{ id: one }, { id: two }], packRules: { packs: [], excluded: [] } });
  const state = emptyAdjustSaveState();
  await saveAdjustSelection('g', selection, [{ id: two, packId: atlas, setIds: ['set'] }], request, state, styles);
  expect(request).toHaveBeenCalledWith('/games/g/assets/allowlist', { method: 'DELETE', json: { ids: [one] } });
  await saveAdjustSelection('g', emptyAdjustSelection(), [], request, state, styles);
  expect(request).toHaveBeenCalledWith('/games/g/assets/allowlist', { method: 'POST', json: { ids: [one] } });
});

it('tracks exclusion changes made by individual asset writes before a later pack choice', async () => {
  const atlas = 'angais-pixel-art-atlas';
  const id = `t1:${atlas}/sprites/1@1.4m`;
  const styles = [
    {
      id: 'set',
      label: 'Set',
      familyId: 'f',
      views: [],
      packs: [{ id: atlas, name: 'Atlas', thumbnailUrl: null, aiGenerated: true }],
    },
  ];
  const assets = new Set<string>();
  const excluded = new Set([id]);
  let pack = false;
  const request = vi.fn(
    async (
      path: string,
      options?: {
        method?: string;
        json: {
          ids: string[];
          packAdditions: string[];
          packRemovals: string[];
          exclusions: string[];
          restore: string[];
        };
      },
    ) => {
      if (!options)
        return {
          assets: [...assets].map((item) => ({ id: item })),
          packRules: { packs: pack ? [{ id: atlas }] : [], excluded: [...excluded] },
        };
      const body = options.json;
      if (path.endsWith('/rules')) {
        if (body.packAdditions.length) pack = true;
        if (body.packRemovals.length) pack = false;
        for (const item of body.exclusions) excluded.add(item);
        for (const item of body.restore) excluded.delete(item);
      } else
        for (const item of body.ids) {
          if (options.method === 'POST') {
            assets.add(item);
            excluded.delete(item);
          } else {
            assets.delete(item);
            excluded.add(item);
          }
        }
      return {};
    },
  );
  const state = emptyAdjustSaveState();
  const inventory = [{ id, packId: atlas, setIds: ['set'], kind: 'sprite' }];
  const want = toggleAdjustChoice(emptyAdjustSelection(), 'asset', id, 'want');
  await saveAdjustSelection('g', want, inventory, request as never, state, styles);
  let group = toggleAdjustChoice(emptyAdjustSelection(), 'pack', atlas, 'want');
  group = toggleAdjustChoice(group, 'asset', id, 'avoid');
  await saveAdjustSelection('g', group, inventory, request as never, state, styles);
  expect(pack).toBe(true);
  expect(excluded.has(id)).toBe(true);
  expect(assets.has(id)).toBe(false);
});

it('reasserts a wanted pack if another writer removes it after the initial read', async () => {
  const atlas = 'angais-pixel-art-atlas';
  const styles = [
    {
      id: 'set',
      label: 'Set',
      familyId: 'f',
      views: [],
      packs: [{ id: atlas, name: 'Atlas', thumbnailUrl: null, aiGenerated: true }],
    },
  ];
  const selection = toggleAdjustChoice(emptyAdjustSelection(), 'pack', atlas, 'want');
  const request = vi
    .fn()
    .mockResolvedValueOnce({ assets: [], packRules: { packs: [{ id: atlas }], excluded: [] } })
    .mockResolvedValueOnce({});
  await saveAdjustSelection('g', selection, [], request, emptyAdjustSaveState(), styles);
  expect(request).toHaveBeenLastCalledWith('/games/g/assets/allowlist/rules', {
    method: 'PATCH',
    json: { packAdditions: [atlas], packRemovals: [], exclusions: [], restore: [] },
  });
});

it('clears an exclusion when an already listed atlas sprite is explicitly wanted', async () => {
  const atlas = 'angais-pixel-art-atlas';
  const id = `t1:${atlas}/sprites/1@1.4m`;
  const selection = toggleAdjustChoice(emptyAdjustSelection(), 'asset', id, 'want');
  const request = vi.fn().mockResolvedValue({ assets: [{ id }], packRules: { packs: [], excluded: [id] } });
  await saveAdjustSelection('g', selection, [{ id, packId: atlas, setIds: [] }], request);
  expect(request).toHaveBeenLastCalledWith('/games/g/assets/allowlist/rules', {
    method: 'PATCH',
    json: { packAdditions: [], packRemovals: [], exclusions: [], restore: [id] },
  });
});

it('restores neutral exclusion state after undoing an individual atlas want', async () => {
  const atlas = 'angais-pixel-art-atlas';
  const id = `t1:${atlas}/sprites/1@1.4m`;
  const assets = new Set<string>();
  const excluded = new Set<string>();
  const request = vi.fn(
    async (
      path: string,
      options?: {
        method?: string;
        json: {
          ids: string[];
          packAdditions: string[];
          packRemovals: string[];
          exclusions: string[];
          restore: string[];
        };
      },
    ) => {
      if (!options)
        return { assets: [...assets].map((item) => ({ id: item })), packRules: { packs: [], excluded: [...excluded] } };
      if (path.endsWith('/rules')) {
        for (const item of options.json.exclusions) excluded.add(item);
        for (const item of options.json.restore) excluded.delete(item);
      } else
        for (const item of options.json.ids) {
          if (options.method === 'POST') {
            assets.add(item);
            excluded.delete(item);
          } else {
            assets.delete(item);
            excluded.add(item);
          }
        }
      return {};
    },
  );
  const state = emptyAdjustSaveState();
  const want = toggleAdjustChoice(emptyAdjustSelection(), 'asset', id, 'want');
  await saveAdjustSelection('g', want, [{ id, packId: atlas, setIds: [] }], request as never, state);
  await saveAdjustSelection('g', emptyAdjustSelection(), [], request as never, state);
  expect(assets.has(id)).toBe(false);
  expect(excluded.has(id)).toBe(false);
});

it('reasserts a wanted asset on a later finish after another writer removes it', async () => {
  const selection = toggleAdjustChoice(emptyAdjustSelection(), 'asset', 'one', 'want');
  const request = vi.fn().mockResolvedValue({ assets: [] });
  const state = emptyAdjustSaveState();
  const inventory = [{ id: 'one', packId: 'p', setIds: [] }];
  await saveAdjustSelection('g', selection, inventory, request, state);
  await saveAdjustSelection('g', selection, inventory, request, state);
  expect(request.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(2);
});

it('saves every other pick when some have left the catalogue, so Finish is never stuck on them', async () => {
  const sprite = 't1:angais-pixel-art-atlas/sprites/1@1.4m';
  const gone = ['asset-7', 'asset-120', sprite];
  const ids = [...Array.from({ length: 150 }, (_, i) => `asset-${i}`), sprite];
  const saved: string[] = [];
  const request = vi.fn(async (_path: string, options?: { json: { ids?: string[]; restore?: string[] } }) => {
    if (!options) return { assets: [] };
    const named = options.json.ids ?? options.json.restore ?? [];
    if (named.some((id) => gone.includes(id))) throw new ApiError(400, { error: 'unknown_asset' });
    saved.push(...named);
    return {};
  });
  const selection = { ...emptyAdjustSelection(), asset: Object.fromEntries(ids.map((id) => [id, 'want' as const])) };
  const inventory = ids.map((id) => ({ id, packId: '', setIds: [] }));
  await saveAdjustSelection('g', selection, inventory, request as never);
  expect(saved.sort()).toEqual(ids.filter((id) => !gone.includes(id)).sort());
});

it('never asks to take back a pick it skipped because it left the catalogue', async () => {
  const request = vi.fn(async (_path: string, options?: { method: string; json: { ids: string[] } }) => {
    if (!options) return { assets: [] };
    if (options.json.ids.includes('gone')) throw new ApiError(400, { error: 'unknown_asset' });
    return {};
  });
  const state = emptyAdjustSaveState();
  const kept = toggleAdjustChoice(emptyAdjustSelection(), 'asset', 'kept', 'want');
  const both = toggleAdjustChoice(kept, 'asset', 'gone', 'want');
  const inventory = ['kept', 'gone'].map((id) => ({ id, packId: '', setIds: [] }));
  await saveAdjustSelection('g', both, inventory, request as never, state);
  await saveAdjustSelection('g', kept, inventory, request as never, state);
  expect(request.mock.calls.filter(([, options]) => options?.method === 'DELETE')).toEqual([]);
});
