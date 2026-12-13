import type { EditorLibrary } from '@ogm/contracts/browser';

import { assetLabels, type MapPack, type Sprites } from './pack';

export function mapAssetLibrary(sprites: Sprites, pack: MapPack, catalogue?: EditorLibrary): EditorLibrary {
  const assets = Object.keys(sprites).sort();
  const labels = assetLabels(assets);
  const metadata = new Map(catalogue?.items.map((item) => [item.id, item]));
  const groups = new Map(catalogue?.groups.map(({ id, label }) => [id, label]));
  const packs = new Map(catalogue?.packs.map(({ id, label }) => [id, label]));
  const usedGroups = new Map<string, string>();
  const usedPacks = new Map<string, string>();
  const items = assets.map((id) => {
    const declared = metadata.get(id);
    const group = declared?.group ?? pack.layerFor(id);
    const set = declared?.pack ?? id.replace(/^t\d:/, '').split('/')[0]!;
    const label = labels.get(id) ?? id;
    usedGroups.set(group, groups.get(group) ?? layerName(group));
    usedPacks.set(set, packs.get(set) ?? layerName(set.replaceAll('-', ' ')));
    return { ...declared, id, label, group, pack: set, tag: declared?.tag ?? label };
  });
  return {
    groups: [...usedGroups].map(([id, label]) => ({ id, label })),
    packs: [...usedPacks].map(([id, label]) => ({ id, label })),
    items,
  };
}

export function layerName(id: string): string {
  const words = id.replace(/-(\d+)$/, ' $1');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function spriteThumbnail(sprites: Sprites, id: string): string | undefined {
  const facings = sprites[id]?.facings;
  return facings?.E ?? (facings ? Object.values(facings)[0] : undefined);
}
