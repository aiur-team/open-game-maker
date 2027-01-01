import { apiUrl } from '../../lib/api/origin';
import type { AssetDislike } from '@ogm/contracts';
import { ApiError } from '../../lib/api/client';
import { audioSource, catalogueMediaUrl, previewUrl, type Asset } from '../../routes/catalogue/api';
import { assetLicence } from '../../routes/catalogue/licence';
import type { AssetBrowserItem } from '../glass/asset-browser/types';

export type AllowlistResult = {
  /** Each with what the catalogue knows about it. */
  assets: { id: string; asset?: Asset | null }[];
  /** What the game's code uses without an approval. */
  used?: Asset[];
  packRules?: { packs: { id: string }[]; excluded: string[] };
  dislikes?: AssetDislike[];
};
export type BrowserAllowed = { ids: string[]; packs: string[]; excluded: string[] };
export type BrowseParams = {
  path: readonly string[];
  q?: string;
  packs?: readonly string[];
  kinds?: readonly string[];
  types?: readonly string[];
  tag?: string;
  use?: 'in-game';
  view?: 'iso' | 'topdown' | 'side';
  sort?: 'az' | 'za';
  allowed?: BrowserAllowed;
  editorKind?: 'animation' | 'music' | 'sfx';
  editorRig?: string;
  results?: boolean;
  includeWaveforms?: false;
  /** Only the first assets, without counts, so the server stops reading once it has them. */
  limit?: number;
  facetsOnly?: boolean;
  /** A game's own names for assets, by id. A search finds them by these names too. */
  names?: Readonly<Record<string, string>>;
};
export type BrowserNode = { id: string; label: string };
export type BrowserCategory = BrowserNode & { count: number; samples: Asset[]; packs: number; ours?: true };
export type BrowserPage = {
  trail: BrowserNode[];
  categories: BrowserCategory[];
  /** The categories below this one in which a search found something. */
  found?: (BrowserNode & { count: number })[];
  packs: Record<string, number>;
  tags?: Record<string, number>;
  assets: Asset[];
  generation?: string;
  nextCursor: string | null;
  editorFilterApplied?: boolean;
};

export function browserAllowed(list: AllowlistResult): BrowserAllowed {
  const { assets, packRules, dislikes } = list;
  const ids = new Set(assets.map(({ id }) => id));
  return {
    ids: [...ids].sort(),
    packs: (packRules?.packs ?? []).map(({ id }) => id).sort(),
    excluded: [
      ...new Set([
        ...(packRules?.excluded ?? []),
        ...(dislikes ?? []).map(({ id }) => id).filter((id) => !ids.has(id)),
      ]),
    ].sort(),
  };
}

/** Whether the game approved an asset, by itself or with its whole pack. */
export function isAllowed(
  allowed: BrowserAllowed | undefined,
  { id, packId }: Pick<AssetBrowserItem, 'id' | 'packId'>,
): boolean {
  if (!allowed || allowed.excluded.includes(id)) return false;
  return allowed.ids.includes(id) || (packId !== undefined && allowed.packs.includes(packId));
}

/** The assets whose own name in the game has every word that is searched for. */
function foundByName({ names, q }: BrowseParams): string[] {
  const words = q?.toLowerCase().split(/\s+/u).filter(Boolean) ?? [];
  if (!names || words.length === 0) return [];
  const has = (name: string) => words.every((word) => name.toLowerCase().includes(word));
  return Object.keys(names).filter((id) => has(names[id]!));
}

/** The catalogue knows only its own names, so what a search finds by a game's name is asked for by id. */
export async function browserPage(input: BrowseParams, cursor?: string, signal?: AbortSignal): Promise<BrowserPage> {
  const { names, ...asked } = input;
  if (!names) return readPage(asked, cursor, signal);
  const { allowed } = asked;
  const ids = foundByName(input);
  const excluded = [...(allowed?.excluded ?? []), ...ids];
  const [page, named] = await Promise.all([
    readPage(allowed && ids.length ? { ...asked, allowed: { ...allowed, excluded } } : asked, cursor, signal),
    ids.length && !cursor && !asked.facetsOnly
      ? readPage(
          { ...asked, q: undefined, limit: 500, allowed: { ids, packs: [], excluded: allowed?.excluded ?? [] } },
          undefined,
          signal,
        )
      : undefined,
  ]);
  const packs = { ...page.packs };
  const first = (named?.assets ?? []).filter(({ id, pack }) => !allowed || isAllowed(allowed, { id, packId: pack.id }));
  // Without a game's list the other answer can hold them too, and has then counted them.
  if (allowed) for (const { pack } of first) packs[pack.id] = (packs[pack.id] ?? 0) + 1;
  const known = new Set(first.map(({ id }) => id));
  const assets = [...first, ...page.assets.filter(({ id }) => !known.has(id))];
  return { ...page, packs, assets: assets.map((asset) => ({ ...asset, title: names[asset.id] ?? asset.title })) };
}

async function readPage(input: BrowseParams, cursor?: string, signal?: AbortSignal): Promise<BrowserPage> {
  const response = await fetch(apiUrl('/api/catalog/browser'), {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...input, cursor }),
    signal,
  });
  if (!response.ok) throw new ApiError(response.status, await response.text());
  const page = (await response.json()) as BrowserPage;
  if (input.editorKind && page.editorFilterApplied !== true) throw new Error('Editor catalogue filter unavailable');
  return page;
}

const audioKinds = new Set(['music', 'sfx', 'voice']);
/** Kinds whose own page plays or turns them; any other plain picture is seen in full from its rating window. */
const pageKinds = new Set([...audioKinds, 'model', 'animation', 'map']);

/** Inside the SSI style its packs drop the style's own name, which the breadcrumb already gives. */
export const packShortLabel = (title: string) => title.replace(/^SSI\s+/i, '').replace(/\s*\(smallscale\s?int\)$/i, '');
export const inSsi = (path: readonly string[]) => path.includes('smallscaleint');

export function asBrowserItem(
  asset: Asset,
  approved?: BrowserAllowed,
  dislikes?: ReadonlyMap<string, AssetDislike>,
  path: readonly string[] = [],
): AssetBrowserItem {
  const dislike = approved?.ids.includes(asset.id) ? undefined : dislikes?.get(asset.id);
  const allowed = isAllowed(approved, { id: asset.id, packId: asset.pack.id });
  const audio = audioKinds.has(asset.kind ?? '');
  const license = assetLicence(asset);
  return {
    id: asset.id,
    name: asset.title,
    kind: asset.kind ?? undefined,
    pack: asset.pack.title,
    packShort: inSsi(path) ? packShortLabel(asset.pack.title) : undefined,
    packId: asset.pack.id,
    image: previewUrl(asset),
    imageMode: audio ? 'cover' : ['sprite', 'sheet', 'tile'].includes(asset.kind ?? '') ? 'pixel' : 'contain',
    license: license === 'In-game' ? undefined : license,
    ours: asset.id.startsWith('t3:') || asset.pack.id.endsWith('-generated'),
    canAllow: asset.rights.uses.includes('in-game'),
    plain: !pageKinds.has(asset.kind ?? '') && !asset.previews.sheet,
    state: dislike ? 'disliked' : allowed ? 'allowed' : approved ? 'unallowed' : undefined,
    ...(audio
      ? {
          audio: {
            src: audioSource(asset),
            waveform: asset.waveform?.peaks,
            waveformUrl: catalogueMediaUrl(asset.waveform?.url),
            duration: asset.durationSeconds,
            sound: asset.sound,
          },
        }
      : {}),
  };
}
