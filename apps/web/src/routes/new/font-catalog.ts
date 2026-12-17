import { apiUrl } from '../../lib/api/origin';
import type { Font } from '@ogm/contracts';

export type FontAsset = {
  id: string;
  title: string;
  pack: { id: string; title: string };
  license: string;
  aiGenerated: boolean;
  rights: { uses: string[]; attribution?: string | null };
  font: Font;
  previews: { source: string };
};

export type FontGroup = {
  key: string;
  family: string;
  pack: FontAsset['pack'];
  faces: FontAsset[];
  categories: NonNullable<Font['categories']>;
};

/** Load all usable font faces from the same rights-filtered catalogue as the asset picker. */
export async function fetchFontAssets(
  signal?: AbortSignal,
  allowAiGenerated = true,
  onPage?: (assets: FontAsset[]) => void,
): Promise<FontAsset[]> {
  const assets: FontAsset[] = [];
  const seenCursors = new Set<string>();
  const seenAssets = new Set<string>();
  let cursor: string | undefined;
  do {
    const query = new URLSearchParams({ kind: 'font', limit: '100' });
    if (!allowAiGenerated) query.set('aiGenerated', 'false');
    if (cursor) query.set('cursor', cursor);
    const response = await fetch(apiUrl(`/api/catalog/assets?${query}`), { credentials: 'include', signal });
    if (!response.ok) throw new Error('Font catalogue unavailable');
    const page = (await response.json()) as { assets: FontAsset[]; nextCursor: string | null };
    const previousCount = assets.length;
    for (const asset of page.assets) {
      if (
        !asset.font ||
        !asset.previews?.source ||
        !asset.rights?.uses?.includes('in-game') ||
        seenAssets.has(asset.id)
      )
        continue;
      assets.push(asset);
      seenAssets.add(asset.id);
    }
    if (assets.length > previousCount && !signal?.aborted) onPage?.([...assets]);
    cursor = page.nextCursor ?? undefined;
    if (cursor && seenCursors.has(cursor)) throw new Error('Font catalogue cursor repeated');
    if (cursor) seenCursors.add(cursor);
  } while (cursor);
  return assets;
}

/** Resolve a style within one family and pack; never synthesize a face the pack does not contain. */
export function resolveFontFace(faces: readonly FontAsset[], bold: boolean, italic: boolean): FontAsset | undefined {
  const target = bold ? 700 : 400;
  return faces
    .filter(({ font }) => {
      const [min, max] = font.weight_range ?? [font.weight ?? 400, font.weight ?? 400];
      return (font.italic === true) === italic && (bold ? max >= 600 : min < 600);
    })
    .map((asset) => {
      const [min, max] = asset.font.weight_range ?? [asset.font.weight ?? 400, asset.font.weight ?? 400];
      return { asset, distance: Math.abs(target - Math.max(min, Math.min(max, target))) };
    })
    .sort((a, b) => a.distance - b.distance)[0]?.asset;
}

/** Keep faces from separate packs apart so a choice retains its own source and licence. */
export function groupFontAssets(assets: readonly FontAsset[]): FontGroup[] {
  const groups = new Map<string, FontGroup>();
  for (const asset of assets) {
    if (!asset.pack?.id || !asset.font?.family) continue;
    const family = asset.font.family.replace(/^\{(.+)\}$/u, '$1');
    const key = JSON.stringify([asset.pack.id, family]);
    let group = groups.get(key);
    if (!group) {
      group = { key, family, pack: asset.pack, faces: [], categories: [] };
      groups.set(key, group);
    }
    group.faces.push(asset);
    for (const category of asset.font.categories ?? []) {
      if (!group.categories.includes(category)) group.categories.push(category);
    }
  }
  return [...groups.values()].sort(
    (a, b) => a.family.localeCompare(b.family) || a.pack.title.localeCompare(b.pack.title),
  );
}

/** Each picker's order on the NgFonts boards (NgFonts, NgFontsSearch, NgFontsFilter); other families follow alphabetically. */
export const boardFontOrder = {
  title: [
    'Cinzel',
    'Pirata One',
    'MedievalSharp',
    'Uncial Antiqua',
    'Press Start 2P',
    'Grenze Gotisch',
    'UnifrakturMaguntia',
    'Almendra',
  ],
  gameText: ['Alegreya', 'Spectral', 'IM Fell English', 'VT323', 'Patrick Hand', 'Nunito', 'Almendra'],
} as const;

/** NgFontsSearch ranks title results in its own order, which differs from the unsearched board's. */
const boardSearchOrder: Partial<Record<keyof typeof boardFontOrder, readonly string[]>> = {
  title: ['MedievalSharp', 'UnifrakturMaguntia', 'Grenze Gotisch', 'Pirata One', 'Almendra', 'Uncial Antiqua'],
};

export function filterFontGroups(
  groups: readonly FontGroup[],
  query: string,
  category?: string,
  slot?: keyof typeof boardFontOrder,
): FontGroup[] {
  const words = query.trim().toLocaleLowerCase();
  const order: readonly string[] = (slot && ((words && boardSearchOrder[slot]) || boardFontOrder[slot])) || [];
  const rank = (group: FontGroup) => {
    const curated = order.indexOf(group.family);
    /* Name matches first in search, then the board's order; the rest keep groupFontAssets' alphabetical order. */
    return (
      (words && !group.family.toLocaleLowerCase().includes(words) ? order.length + 1 : 0) +
      (curated < 0 ? order.length : curated)
    );
  };
  return groups
    .filter((group) => {
      if (category && !group.categories.some((value) => value === category)) return false;
      return (
        !words || [group.family, group.pack.title, ...group.categories].join(' ').toLocaleLowerCase().includes(words)
      );
    })
    .sort((a, b) => rank(a) - rank(b));
}

export type FontSelection = { assetId: string; bold: boolean; italic: boolean };

/** Select a real face, preferring a regular face where the pack provides one. */
export function selectFontGroup(group: FontGroup): FontSelection | undefined {
  for (const [bold, italic] of [
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ] as const) {
    const face = resolveFontFace(group.faces, bold, italic);
    if (face) return { assetId: face.id, bold, italic };
  }
  return undefined;
}

const defaultFamilies = { title: ['Cinzel', 'display'], gameText: ['Alegreya', 'serif'] } as const;

/** The board's default pick for a slot (NgFonts.dc.html); other families only once the whole catalogue has loaded. */
export function defaultFontSelection(
  groups: readonly FontGroup[],
  slot: keyof typeof defaultFamilies,
  complete: boolean,
): FontSelection | undefined {
  const [family, category] = defaultFamilies[slot];
  const group =
    groups.find((item) => item.family === family) ??
    (complete ? (groups.find((item) => item.categories.includes(category)) ?? groups[0]) : undefined);
  return group && selectFontGroup(group);
}

/** Style toggles only select a face that exists in the same pack and family. */
export function changeFontStyle(
  group: FontGroup,
  current: FontSelection,
  style: Partial<Pick<FontSelection, 'bold' | 'italic'>>,
): FontSelection | undefined {
  if (!group.faces.some((face) => face.id === current.assetId)) return undefined;
  const bold = style.bold ?? current.bold;
  const italic = style.italic ?? current.italic;
  const face = resolveFontFace(group.faces, bold, italic);
  return face ? { assetId: face.id, bold, italic } : undefined;
}
