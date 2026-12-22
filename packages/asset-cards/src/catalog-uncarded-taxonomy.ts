import type { CatalogAsset } from './catalog.js';
import { rememberRecoveredTaxonomy } from './catalog-taxonomy.js';
import { smallscaleintContent } from './smallscaleint-content.js';
import { limezuModernView } from './limezu-modern-view.js';
import type { ResolvedCard } from './types.js';

export function uncardedContent(pack: string, path: string, kind: CatalogAsset['kind']): string | undefined {
  const content = smallscaleintContent(pack, path);
  return content ?? (pack.startsWith('smallscaleint-') && kind === 'tile' ? 'unknown' : undefined);
}

export function rememberUncardedTaxonomy(asset: CatalogAsset, path: string, collection?: ResolvedCard): void {
  const drawnView = limezuModernView(asset.pack.id, collection?.collection_info?.drawn_view, path);
  const subkind = uncardedContent(asset.pack.id, path, asset.kind);
  const legacyAlias = asset.style === 'isometric-2d' && !collection?.resolved.style_family;
  const legacyPov = collection?.resolved.style_family === 'isometric-2d' ? collection.resolved.pov_fit : undefined;
  if (drawnView || subkind || legacyAlias || legacyPov?.length)
    rememberRecoveredTaxonomy(asset, {
      ...(drawnView ? { drawnView } : {}),
      ...(subkind ? { subkind } : {}),
      ...(legacyAlias ? { styleFamily: null } : {}),
      ...(legacyPov?.length ? { pov: legacyPov } : {}),
    });
}
