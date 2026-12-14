import type { CatalogAsset } from './catalog.js';

type Assets = { byId: Map<string, CatalogAsset>; byPack: Map<string, CatalogAsset[]> };
const cache = new WeakMap<CatalogAsset[], { length: number; pending: Promise<Assets> }>();

/** Build once per immutable catalogue projection; yield while indexing large libraries. */
export function taxonomyAssetIndex(assets: CatalogAsset[]): Promise<Assets> {
  const cached = cache.get(assets);
  if (cached?.length === assets.length) return cached.pending;
  const length = assets.length;
  const pending = (async () => {
    const byId = new Map<string, CatalogAsset>();
    const byPack = new Map<string, CatalogAsset[]>();
    for (let at = 0; at < length; at++) {
      if (at % 512 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
      const asset = assets[at]!;
      if (!byId.has(asset.id)) byId.set(asset.id, asset);
      const pack = byPack.get(asset.pack.id) ?? [];
      pack.push(asset);
      byPack.set(asset.pack.id, pack);
    }
    if (assets.length !== length) throw new Error('catalog changed during taxonomy indexing');
    return { byId, byPack };
  })();
  cache.set(assets, { length, pending });
  void pending.catch(() => {
    if (cache.get(assets)?.pending === pending) cache.delete(assets);
  });
  return pending;
}
