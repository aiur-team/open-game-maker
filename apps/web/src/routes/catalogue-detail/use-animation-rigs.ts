import { useQuery } from '@tanstack/react-query';
import { catalogueAsset, cataloguePage, previewUrl, type Asset } from '../catalogue/api';
import { gameRigSource } from './game-rig';

export function useAnimationRigs(asset: Asset | undefined, rigId: string) {
  const animation = asset?.kind === 'animation' && !!asset.previews.source && !!asset.clips?.length;
  const modelRig = asset?.targetRigId;
  const models = useQuery({
    queryKey: ['catalogue-preview-rigs', modelRig],
    queryFn: ({ signal }) => cataloguePage({ kind: 'model', use: 'in-game', modelRig }, null, signal),
    enabled: animation && !!modelRig,
  });
  const explicit = useQuery({
    queryKey: ['catalogue-asset', rigId],
    queryFn: ({ signal }) => catalogueAsset(rigId, signal),
    enabled: animation && !!rigId,
  });

  const compatible = (models.data?.assets ?? []).filter((entry) => entry.rigId === modelRig && gameRigSource(entry));
  const rig = gameRigSource(explicit.data)
    ? explicit.data
    : (compatible.find((entry) => entry.pack.id === asset?.pack.id) ?? compatible[0]);
  const fallback = compatible.find((entry) => entry.id !== rig?.id) ?? compatible[0];
  return {
    rigSource: gameRigSource(rig),
    fallbackRigSource: gameRigSource(fallback),
    rigThumbnail: rig ? previewUrl(rig) : undefined,
  };
}
