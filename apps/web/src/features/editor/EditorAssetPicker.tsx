import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { EditorPicker, type EditorAssetSelection } from '../../components/glass';
import { api } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { catalogueMediaUrl, type Asset } from '../../routes/catalogue/api';
import type { ControlContext } from './Inspector';
import { assetPickerOptions } from './asset-picker-options';
import { editorAssetCompatible } from './editor-asset-compatibility';

/** The game's approved assets, which an editor slot picks from. */
export function useEditorAssets(gameId: string, enabled = true) {
  const userId = useSession().data?.user.id;
  return useQuery({
    queryKey: ['editor-picker-allowlist', gameId, userId],
    queryFn: () =>
      api<{ assets: { id: string; asset: Asset | null }[]; used?: Asset[] }>(
        `/games/${encodeURIComponent(gameId)}/assets/allowlist`,
      ),
    enabled,
  });
}

export function EditorAssetPicker({
  gameId,
  context,
  onAdd,
  addDisabled,
  onUndo,
  onSwap,
}: {
  gameId: string;
  context: ControlContext;
  onAdd(): void;
  addDisabled?: boolean;
  onUndo(): void;
  onSwap(selection: EditorAssetSelection): void;
}) {
  const widget = context.control.widget;
  const list = useEditorAssets(gameId);
  const current = context.value;
  // A silenced sound slot plays no asset, so any track can take its place.
  const currentId =
    current && typeof current === 'object' && 'id' in current && typeof current.id === 'string'
      ? current.id
      : current === null
        ? ''
        : undefined;
  const clip =
    current && typeof current === 'object' && 'clip' in current && typeof current.clip === 'string'
      ? current.clip
      : undefined;
  const fallback = context.control.default;
  const defaultId = fallback && typeof fallback === 'object' && 'id' in fallback ? fallback.id : undefined;
  const kind = widget.kind === 'asset' ? widget.assetKind : undefined;
  const rigId = widget.kind === 'asset' ? widget.rigId : undefined;
  // Unrelated game/editor updates must not restart the preview's WebGL stages.
  const projection = useMemo(() => {
    if (!kind || currentId === undefined) return undefined;
    const rigs = [...(list.data?.assets ?? []).map(({ asset }) => asset), ...(list.data?.used ?? [])].flatMap(
      (asset) =>
        kind === 'animation' &&
        rigId &&
        asset?.kind === 'model' &&
        asset.rigId === rigId &&
        catalogueMediaUrl(asset.previews.source)
          ? [asset]
          : [],
    );
    const rig = rigs.find((asset) => asset.id === defaultId) ?? rigs.find((asset) => asset.id === currentId) ?? rigs[0];
    const rigSource = catalogueMediaUrl(rig?.previews.source);
    const rigResources = rig?.sourceResources?.flatMap((entry) => {
      const url = catalogueMediaUrl(entry.url);
      return url ? [{ path: entry.path, url }] : [];
    });
    const assets = (list.data?.assets ?? []).flatMap(({ asset }) =>
      asset && editorAssetCompatible(asset, kind, rigId, true) ? assetPickerOptions(asset, kind) : [],
    );
    return { assets, rigSource, rigResources };
  }, [list.data, kind, rigId, currentId, defaultId]);
  if (!kind || currentId === undefined || !projection) return null;
  const { assets, rigSource, rigResources } = projection;
  if (list.isPending) return null;
  if (list.isError) return <p role="alert">Could not load assets.</p>;
  return (
    <EditorPicker
      title={context.control.label}
      kind={kind}
      assets={assets}
      current={{ id: currentId, ...(clip ? { clip } : {}) }}
      rigSource={rigSource}
      rigResources={rigResources}
      onAdd={onAdd}
      addDisabled={addDisabled}
      onUndo={onUndo}
      onSwap={onSwap}
    />
  );
}
