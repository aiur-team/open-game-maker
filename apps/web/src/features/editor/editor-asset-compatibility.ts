import { catalogueMediaUrl, type Asset } from '../../routes/catalogue/api';

type EditorAssetKind = 'animation' | 'music' | 'sfx';
type EditorCandidate = Pick<Asset, 'kind' | 'cardType' | 'unindexed' | 'rigId' | 'targetRigId' | 'previews' | 'clips'>;

/** The catalogue and picker must agree on which assets can actually be previewed and used in a slot. */
export function editorAssetCompatible(
  asset: EditorCandidate,
  kind: EditorAssetKind,
  rigId?: string,
  existing = false,
): boolean {
  if (asset.cardType === 'collection' || (asset.unindexed && !existing)) return false;
  const ownClips = kind === 'animation' && !!rigId && asset.kind === 'model' && asset.rigId === rigId;
  if (!ownClips && (asset.kind !== kind || (rigId && asset.targetRigId !== rigId))) return false;
  const source = existing
    ? (asset.previews.source ?? asset.previews.loop ?? asset.previews.clip)
    : asset.previews.source;
  if (!catalogueMediaUrl(source)) return false;
  return kind !== 'animation' || (asset.clips?.length ?? 0) > 0;
}
