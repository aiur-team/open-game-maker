import { apiOrigin, apiUrl } from '../../lib/api/origin';
import { ApiError } from '../../lib/api/client';

async function catalogRequest<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(apiUrl(`/api/catalog${path}`), { credentials: 'include', signal });
  const text = await response.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    /* Preserve non-JSON error responses. */
  }
  if (!response.ok) throw new ApiError(response.status, body);
  return body as T;
}

export type Asset = {
  id: string;
  title: string;
  kind: string | null;
  cardType?: 'collection';
  unindexed?: boolean;
  tags?: string[];
  /** Music genres (`describe.genre`), on audio assets. */
  genres?: string[];
  pack: { id: string; title: string; vendor?: string };
  type?: string;
  license: string;
  rights: { uses: string[]; attribution: string | null };
  aiGenerated: boolean;
  usedIn: { game: string; file?: string; line?: number }[];
  previews: {
    thumb?: string;
    specimen?: string;
    diorama?: string;
    sheet?: string;
    source?: string;
    clip?: string;
    phone?: string;
    loop?: string;
  };
  clips?: { name: string; duration_s: number; thumb?: string; canonical?: string }[];
  rigId?: string;
  targetRigId?: string;
  mannequin?: boolean;
  durationSeconds?: number;
  waveform?: { url: string; source?: string; peaks?: number[] };
  sourceResources?: { path: string; url: string }[];
  sprite?: {
    sheet: { frame_w: number; frame_h: number; cols: number; rows: number; spacing_px?: number; margin_px?: number };
    animations: { name: string; frames: number[]; fps?: number }[];
  };
};
export type Facets = Record<string, Record<string, number>>;
export type Page = { assets: Asset[]; facets: Facets; nextCursor: string | null };
export type CatalogueAssetTile = Pick<
  Asset,
  'id' | 'title' | 'kind' | 'cardType' | 'pack' | 'license' | 'rights' | 'usedIn' | 'previews'
>;
export type Filters = { q: string; kind: string; style: string; pack: string; license: string; rights: string };
/** Kind, style, pack and type take several values: an asset matches any one of them. `tag` takes one use tag. */
/** `use` narrows to one rights use (the default `all` lists every asset); the other keys are filters. */
export type Query = Partial<Record<keyof Filters | 'type' | 'tag' | 'genre' | 'use' | 'modelRig', string | string[]>>;

export function cataloguePage(filters: Query, cursor?: string | null, signal?: AbortSignal, limit = 48): Promise<Page> {
  return catalogRequest(`/assets?${pageParams(filters, cursor, limit)}`, signal);
}

/** Bulk actions need identity and rights, so omit the per-file preview and waveform lookup. */
export function catalogueTilePage(
  filters: Query & { aiGenerated?: 'false' },
  cursor: string | null | undefined,
  signal: AbortSignal | undefined,
  limit: number,
): Promise<Omit<Page, 'assets'> & { assets: CatalogueAssetTile[] }> {
  const params = pageParams(filters, cursor, limit);
  params.set('view', 'tile');
  return catalogRequest(`/assets?${params}`, signal);
}

function pageParams(filters: Query, cursor: string | null | undefined, limit: number): URLSearchParams {
  const params = new URLSearchParams({ use: 'all', limit: String(limit) });
  for (const [key, value] of Object.entries(filters))
    for (const item of Array.isArray(value) ? value : [value])
      if (item && key === 'use') params.set(key, item);
      else if (item) params.append(key, item);
  if (cursor) params.set('cursor', cursor);
  return params;
}

export type CataloguePack = {
  id: string;
  title: string;
  counts?: Record<string, number>;
  vendor?: string;
  license?: string;
  rights?: { uses: string[]; attribution: string | null } | null;
};

export function cataloguePacks(signal?: AbortSignal): Promise<{ packs: CataloguePack[] }> {
  return catalogRequest('/packs', signal);
}

export function catalogueAsset(id: string, signal?: AbortSignal): Promise<Asset> {
  return catalogRequest(`/assets/${encodeURIComponent(id)}`, signal);
}

function cataloguePath(url?: string): string | undefined {
  const path = apiOrigin && url?.startsWith(`${apiOrigin}/`) ? url.slice(apiOrigin.length) : url;
  if (!path?.startsWith('/api/catalog/') || path.includes('\\')) return undefined;
  try {
    return new URL(path, 'https://catalogue.invalid').pathname.startsWith('/api/catalog/') ? path : undefined;
  } catch {
    return undefined;
  }
}

export function catalogueMediaUrl(url?: string): string | undefined {
  const path = cataloguePath(url);
  return path && apiUrl(path);
}

export function showcaseThumb(url: string | undefined) {
  const path = cataloguePath(url);
  return path?.startsWith('/api/catalog/style-sets/') ? { src: apiUrl(path), mode: 'cover' as const } : undefined;
}

export function previewUrl(asset: Pick<Asset, 'previews'>): string | undefined {
  const path = asset.previews.thumb ?? asset.previews.specimen ?? asset.previews.diorama ?? asset.previews.sheet;
  return catalogueMediaUrl(path);
}

/** The short intake clip plays before the original, so browsing never streams a full file when a clip exists (#3443). */
export function audioSource(asset: Asset): string | undefined {
  return catalogueMediaUrl(asset.previews.loop ?? asset.previews.clip ?? asset.previews.source);
}

/** Peaks are small server-generated metadata, never a browser-side audio decode. */
export function catalogueWaveform(
  path: string,
  signal?: AbortSignal,
): Promise<{ peaks?: number[]; pending?: boolean; retryAfterMs?: number }> {
  const safePath = cataloguePath(path);
  if (!safePath) return Promise.reject(new Error('Invalid catalogue waveform URL'));
  return catalogRequest(safePath.slice('/api/catalog'.length), signal);
}
