import type { EditorPickerAsset } from '../../components/glass';
import { catalogueMediaUrl, previewUrl, type Asset } from '../../routes/catalogue/api';

export function assetPickerOptions(asset: Asset, kind: 'animation' | 'music' | 'sfx'): EditorPickerAsset[] {
  const source = catalogueMediaUrl(asset.previews.source ?? asset.previews.loop ?? asset.previews.clip);
  if (!source) return [];
  const base = {
    id: asset.id,
    title: asset.title,
    source,
    pack: asset.pack.title,
    license: asset.license,
    duration: asset.durationSeconds ?? 0,
    thumb: previewUrl(asset),
    resources: asset.sourceResources?.flatMap((entry) => {
      const url = catalogueMediaUrl(entry.url);
      return url ? [{ path: entry.path, url }] : [];
    }),
  };
  return kind === 'animation'
    ? (asset.clips ?? []).map((clip) => ({
        ...base,
        title: clip.name,
        clip: clip.name,
        duration: clip.duration_s,
        thumb: catalogueMediaUrl(clip.thumb) ?? base.thumb,
      }))
    : [base];
}
