import { apiUrl } from '../../lib/api/origin';
import type { AssetBrowserImage, AssetBrowserScope } from '../glass/asset-browser/types';
import { ApiError } from '../../lib/api/client';

const visualLooks = new Map([
  ['pixel', 'pixel-art'],
  ['lowpoly', 'low-poly'],
  ['flat2d', '2d'],
  ['hd', 'hd'],
  ['unknown', 'unknown'],
]);
const audioKinds = new Set(['music', 'sfx', 'ambience', 'voice']);

/** Translate only positions shared by the signed browser and the v1 taxonomy. */
export function thumbnailTaxonomyPath(path: readonly string[]): readonly string[] | undefined {
  const [type, branch] = path;
  if (path.length > 4) return undefined;
  if (type === 'audio' && (branch === undefined || audioKinds.has(branch))) {
    return branch === 'voice' && path[2] === 'other' ? [...path.slice(0, 2), 'unknown', ...path.slice(3)] : path;
  }
  if (type !== 'visual') return undefined;
  if (branch === undefined) return path;
  const look = visualLooks.get(branch);
  return look ? [type, look, ...path.slice(2)] : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function scopedThumbnailUrl(value: unknown, prefix: string): string | undefined {
  if (typeof value !== 'string' || !value.startsWith(prefix)) return undefined;
  const digest = value.slice(prefix.length);
  if (!/^[a-f0-9]{64}$/u.test(digest)) return undefined;
  return new URL(value, 'https://catalogue.invalid').pathname === value ? apiUrl(value) : undefined;
}

export function categoryTaxonomyThumbnail(
  tree: unknown,
  gameId: string,
  scope: AssetBrowserScope,
  path: readonly string[],
): AssetBrowserImage | undefined {
  if (!isRecord(tree) || tree.version !== 1 || tree.scope !== scope) return undefined;
  let siblings = tree.nodes;
  let node: Record<string, unknown> | undefined;
  let voice: Record<string, unknown> | undefined;
  for (const [index, id] of path.entries()) {
    if (!Array.isArray(siblings)) return undefined;
    node = siblings.find((value: unknown) => isRecord(value) && value.id === id);
    const knownVoicePack =
      path.length === 3 ||
      (path.length === 4 &&
        Array.isArray(voice?.children) &&
        voice.children.some(
          (style: unknown) =>
            isRecord(style) &&
            Array.isArray(style.children) &&
            style.children.some((child: unknown) => isRecord(child) && child.id === path[3]),
        ));
    if (!node && voice && path[2] === 'unknown' && index >= 2 && knownVoicePack) {
      node = voice;
      break;
    }
    if (!node) return undefined;
    if (index === 1 && path[0] === 'audio' && id === 'voice') voice = node;
    siblings = node.children;
  }
  const thumbnail = node?.thumbnail;
  if (!isRecord(thumbnail)) return undefined;
  const prefix = `/api/v1/games/${encodeURIComponent(gameId)}/assets/taxonomy/thumbnails/`;
  const src = scopedThumbnailUrl(thumbnail.url, prefix);
  if (!src) return undefined;
  const src2x = scopedThumbnailUrl(thumbnail.url2x, prefix);
  return { src, src2x: src2x !== src ? src2x : undefined, mode: 'cover' };
}

export async function catalogueTaxonomyThumbnails(signal: AbortSignal): Promise<unknown> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 10_000);
  try {
    const response = await fetch(apiUrl('/api/catalog/taxonomy/thumbnails'), {
      credentials: 'include',
      signal: controller.signal,
    });
    if (!response.ok) throw new ApiError(response.status, null);
    return await response.json();
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}

const globalPackIndexes = new WeakMap<object, Map<string, unknown>>();

function globalPackIndex(thumbnails: Record<string, unknown>): Map<string, unknown> {
  let index = globalPackIndexes.get(thumbnails);
  if (index) return index;
  index = new Map();
  for (const [key, thumbnail] of Object.entries(thumbnails)) {
    try {
      const path: unknown = JSON.parse(key);
      if (!Array.isArray(path) || path.length !== 5 || path[0] !== 'visual') continue;
      for (const short of [
        [path[0], path[1], path[4]],
        [path[0], path[1], path[4], path[3]],
      ]) {
        const lookup = JSON.stringify(short);
        if (!index.has(lookup)) index.set(lookup, thumbnail);
      }
    } catch {
      continue;
    }
  }
  globalPackIndexes.set(thumbnails, index);
  return index;
}

export function globalTaxonomyThumbnail(tree: unknown, browserPath: readonly string[]): AssetBrowserImage | undefined {
  if (!isRecord(tree) || tree.version !== 1 || !isRecord(tree.thumbnails)) return undefined;
  const path = thumbnailTaxonomyPath(browserPath);
  if (!path) return undefined;
  const key = JSON.stringify(path);
  const thumbnail =
    tree.thumbnails[key] ??
    (path[0] === 'visual' && path.length >= 3 ? globalPackIndex(tree.thumbnails).get(key) : undefined);
  if (!isRecord(thumbnail)) return undefined;
  const prefix = '/api/catalog/taxonomy/thumbnails/';
  const src = scopedThumbnailUrl(thumbnail.url, prefix);
  if (!src) return undefined;
  const src2x = scopedThumbnailUrl(thumbnail.url2x, prefix);
  return { src, src2x: src2x !== src ? src2x : undefined, mode: 'cover' };
}
