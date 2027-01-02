import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { useAllowlist } from '../../components/asset-browser/use-allowlist';
import { AnimationPreview } from '../../components/glass';
import { catalogueAsset, catalogueMediaUrl, type Asset } from '../../routes/catalogue/api';
import { slotPicks, startingClip, type SlotPick } from './asset-slots';
import type { ControlContext } from './control-context';

/** An asset with all its clips. The browser's lists hold only the first one. */
export function useClips(id: string | undefined) {
  return useQuery({
    queryKey: ['catalogue-asset', id],
    queryFn: ({ signal }) => catalogueAsset(id!, signal),
    enabled: id !== undefined,
    staleTime: 300_000,
    retry: false,
  });
}

const sourceOf = (asset: Asset | undefined) => catalogueMediaUrl(asset?.previews.source);
const resourcesOf = (asset: Asset | undefined) =>
  asset?.sourceResources?.flatMap(({ path, url }) => {
    const source = catalogueMediaUrl(url);
    return source ? [{ path, url: source }] : [];
  });

/** An asset that moves on the slot's own character, with its clips to choose from (CatEditorAnim.dc.html). */
export function SlotClips({
  gameId,
  slot,
  assetId,
  chosen,
  onChoose,
}: {
  gameId: string;
  slot: ControlContext;
  assetId: string;
  /** The clip that was chosen before. */
  chosen?: string;
  onChoose(clip: string): void;
}) {
  const { widget, default: shipped } = slot.control;
  const rigId = widget.kind === 'asset' ? widget.rigId : undefined;
  const own = (shipped as Partial<SlotPick> | null | undefined)?.id;
  const now = slotPicks(slot)[0];
  const game = useAllowlist(gameId);
  const { data: asset, isLoading } = useClips(assetId);
  const [before] = useState(chosen);

  const starts = before ?? (asset && startingClip(slot, asset));
  // A new list or character restarts the stage, so they stay the same until what they show changes.
  const clips = useMemo(
    () =>
      (asset?.clips ?? [])
        .map(({ name, duration_s, thumb }) => ({
          name,
          duration_s,
          thumb: catalogueMediaUrl(thumb),
          note: assetId === now?.id && name === now.clip ? 'Now' : undefined,
        }))
        .sort((a, b) => Number(b.name === starts) - Number(a.name === starts)),
    [asset, assetId, now?.id, now?.clip, starts],
  );
  const stage = useMemo(() => {
    const models = [...(game.data?.assets.map((entry) => entry.asset) ?? []), ...(game.data?.used ?? [])].flatMap(
      (model) => (rigId && model?.kind === 'model' && model.rigId === rigId && sourceOf(model) ? [model] : []),
    );
    const character = models.find(({ id }) => id === own) ?? models.find(({ id }) => id === now?.id) ?? models[0];
    return {
      defaultRigSource: sourceOf(character),
      rigResources: resourcesOf(character),
      resources: resourcesOf(asset),
    };
  }, [game.data, asset, rigId, own, now?.id]);

  const source = sourceOf(asset);
  if (isLoading || game.isLoading) return <p role="status">Loading preview…</p>;
  if (!asset || !source || clips.length === 0) return <p role="alert">Preview unavailable</p>;
  return (
    <AnimationPreview
      compact
      source={source}
      clips={clips}
      {...stage}
      mannequin={asset.mannequin}
      poseThumbnails
      onClipSelect={(index) => onChoose(clips[index]!.name)}
    />
  );
}
