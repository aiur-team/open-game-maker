import type { AssetBrowserImage, AssetBrowserScope } from '../glass/asset-browser/types';

const visualLooks = new Map([
  ['pixel', 'pixel-art'],
  ['lowpoly', 'low-poly'],
  ['flat2d', '2d'],
  ['hd', 'hd'],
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
  return new URL(value, 'https://catalogue.invalid').pathname === value ? value : undefined;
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
