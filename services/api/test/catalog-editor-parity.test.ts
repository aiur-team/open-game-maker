import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import { buildCatalog, buildIndex, searchCatalogPage, type CatalogAsset } from '@ogm/asset-cards';
import { editorAssetCompatible } from '../../../apps/web/src/features/editor/editor-asset-compatibility';
import { createApp } from '../src/app/app.js';
import { catalogAssetRoutes } from '../src/catalog/assets.js';
import { waveformCache } from '../src/catalog/waveforms.js';
import { asUser, installUsers, makeDeps } from './helpers.js';

it('applies the same editor compatibility rules before API paging and in the picker', async () => {
  const root = fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url));
  const catalogue = buildCatalog(await buildIndex(root), [{ id: 'kenney-mini-dungeon' }]);
  const template = catalogue.assets.find((asset) => asset.cardType !== 'collection')!;
  const base = {
    ...template,
    previews: { source: '/api/catalog/media/asset' },
    clips: [{ name: 'move', duration_s: 1 }],
  };
  const candidate = (id: string, value: Partial<CatalogAsset>): CatalogAsset => ({ ...base, id, ...value });
  catalogue.assets = [
    candidate('music', { kind: 'music' }),
    candidate('sound', { kind: 'sfx', previews: { source: '/api/catalog/media/sound' } }),
    candidate('clip', { kind: 'animation', targetRigId: 'rig:hero' }),
    candidate('model', { kind: 'model', rigId: 'rig:hero' }),
    candidate('wrong-rig', { kind: 'animation', targetRigId: 'rig:other' }),
    candidate('missing-clip', { kind: 'animation', targetRigId: 'rig:hero', clips: [] }),
    candidate('missing-source', { kind: 'music', previews: {} }),
    candidate('preview-only', { kind: 'music', previews: { loop: '/api/catalog/media/preview' } }),
    candidate('animation-preview-only', {
      kind: 'animation',
      targetRigId: 'rig:hero',
      previews: { clip: '/api/catalog/media/preview' },
    }),
    candidate('unsafe-source', { kind: 'music', previews: { source: '/api/catalog/../private' } }),
    candidate('unindexed', { kind: 'music', unindexed: true }),
    candidate('collection', { kind: 'music', cardType: 'collection' }),
  ];
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'editor-parity',
      email: 'editor-parity@example.test',
      displayName: 'Editor parity',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  const waveforms = waveformCache(root);
  const describeWaveform = vi.spyOn(waveforms, 'describe');
  const app = createApp(deps);
  app.route(
    '/api/catalog',
    catalogAssetRoutes(async () => catalogue, waveforms),
  );
  for (const [editorKind, editorRig] of [
    ['music', undefined],
    ['sfx', undefined],
    ['animation', undefined],
    ['animation', 'rig:hero'],
  ] as const) {
    const web = catalogue.assets
      .filter((asset) => editorAssetCompatible(asset, editorKind, editorRig))
      .map((asset) => asset.id)
      .sort();
    const api = searchCatalogPage(catalogue, { editorKind, editorRig }, 100)
      .assets.map((asset) => asset.id)
      .sort();
    expect(api, `${editorKind} ${editorRig ?? ''}`).toEqual(web);
    expect(api).not.toContain('preview-only');
    expect(api).not.toContain('animation-preview-only');
    const params = new URLSearchParams({ editorKind, view: 'tile', use: 'all', limit: '100' });
    if (editorRig) params.set('editorRig', editorRig);
    const response = await app.request(`/api/catalog/assets?${params}`, { headers: asUser('editor-parity') });
    expect(response.status).toBe(200);
    const page = (await response.json()) as { editorFilterApplied: boolean; assets: CatalogAsset[] };
    expect(page.editorFilterApplied).toBe(true);
    expect(page.assets.map((asset) => asset.id).sort()).toEqual(api);
    expect(
      page.assets
        .filter((asset) => editorAssetCompatible(asset, editorKind, editorRig))
        .map((asset) => asset.id)
        .sort(),
    ).toEqual(api);
  }
  expect(describeWaveform).not.toHaveBeenCalled();
});
