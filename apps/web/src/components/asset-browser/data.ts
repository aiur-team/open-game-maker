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
};
export type BrowserNode = { id: string; label: string };
export type BrowserCategory = BrowserNode & { count: number; samples: Asset[]; packs: number };
export type BrowserPage = {
  trail: BrowserNode[];
  categories: BrowserCategory[];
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

export async function browserPage(input: BrowseParams, cursor?: string, signal?: AbortSignal): Promise<BrowserPage> {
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

export function asBrowserItem(
  asset: Asset,
  approved?: BrowserAllowed,
  dislikes?: ReadonlyMap<string, AssetDislike>,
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
    packId: asset.pack.id,
    image: previewUrl(asset),
    imageMode: audio ? 'cover' : ['sprite', 'sheet', 'tile'].includes(asset.kind ?? '') ? 'pixel' : 'contain',
    license: license === 'In-game' ? undefined : license,
    ours: asset.id.startsWith('t3:') || asset.pack.id.endsWith('-generated'),
    canAllow: asset.rights.uses.includes('in-game'),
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
