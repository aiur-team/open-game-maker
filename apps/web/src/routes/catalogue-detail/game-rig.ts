import { catalogueMediaUrl, type Asset } from '../catalogue/api';

/** Only in-game models with a self-contained source may be offered as a game rig. */
export function gameRigSource(asset?: Asset): string | undefined {
  if (asset?.kind !== 'model' || !asset.rights.uses.includes('in-game') || asset.sourceResources?.length)
    return undefined;
  return catalogueMediaUrl(asset.previews.source);
}
