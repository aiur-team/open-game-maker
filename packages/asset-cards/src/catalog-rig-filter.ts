import type { CatalogAsset, CatalogQuery } from './catalog.js';

export function matchesRigQuery(asset: CatalogAsset, query: CatalogQuery): boolean {
  if (
    query.modelRig &&
    (asset.kind !== 'model' || asset.unindexed || asset.rigId !== query.modelRig || !asset.previews.source)
  )
    return false;
  if (!query.editorKind) return true;
  if (asset.unindexed || asset.cardType === 'collection') return false;
  const ownClips =
    query.editorKind === 'animation' && !!query.editorRig && asset.kind === 'model' && asset.rigId === query.editorRig;
  if (!ownClips && (asset.kind !== query.editorKind || (query.editorRig && asset.targetRigId !== query.editorRig)))
    return false;
  const source = asset.previews.source;
  if (!source?.startsWith('/api/catalog/') || source.includes('\\')) return false;
  try {
    return (
      new URL(source, 'https://catalogue.invalid').pathname.startsWith('/api/catalog/') &&
      (query.editorKind !== 'animation' || asset.clips.length > 0)
    );
  } catch {
    return false;
  }
}
