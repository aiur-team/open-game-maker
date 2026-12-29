import { lstat, readdir, realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, join, relative } from 'node:path';

import {
  atlasExtractedRoot,
  cardById,
  isAtlasSpriteId,
  readAtlasRgba,
  type CatalogIndex,
  type CatalogMediaRole,
} from '@ogm/asset-cards';
import type { Hono } from 'hono';
import sharp from 'sharp';

import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { requireOriginal } from '../asset-originals/policy.js';
import { catalogAssetFileRoutes } from './asset-files.js';
import type { CatalogSource } from './cache.js';
import { streamMedia, type MediaFile } from './byte-range.js';
import { optimizedThumbnail, type ThumbnailSource } from './thumbnail-cache.js';
import { supportsPrivateTiles } from './private-tile-capability.js';

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.aif': 'audio/aiff',
  '.aiff': 'audio/aiff',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.fbx': 'application/octet-stream',
  '.obj': 'text/plain',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};
const RASTER = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const PREVIEWS = new Set(['thumb', 'sheet', 'waveform', 'clip', 'phone', 'specimen', 'diorama', 'loop']);
// The map intake renderer names these WebP derivatives by the hash of the original.
const PRIVATE_MAP_THUMB = /^private\/previews\/([a-f0-9]{2})\/\1[a-f0-9]{14}-thumb\.webp$/u;

async function tileResponse(
  root: string,
  source: ThumbnailSource,
  role: string,
  url: string,
  ifNoneMatch: string | undefined,
  pixel: boolean,
  supports: () => Promise<boolean>,
  signal: AbortSignal,
): Promise<Response> {
  const tile = await optimizedThumbnail(root, source, { pixel, beforeGenerate: supports, signal });
  signal.throwIfAborted();
  if (!(await supports())) throw new Error('private thumbnail protection unavailable');
  signal.throwIfAborted();
  const requested = /^tile-([a-f0-9]{64})$/.exec(role)?.[1];
  if (requested && requested !== tile.digest) return new Response(null, { status: 404 });
  const location = new URL(url);
  if (!requested) location.pathname = location.pathname.replace(/\/tile$/, `/tile-${tile.digest}`);
  const etag = `"${tile.digest}"`;
  const headers = {
    'Cache-Control': 'private, max-age=0, must-revalidate, immutable',
    'Content-Location': `${location.pathname}${location.search}`,
    ETag: etag,
    Vary: 'Cookie, Authorization',
  };
  if (ifNoneMatch === etag) return new Response(null, { status: 304, headers });
  return new Response(new Uint8Array(tile.bytes), {
    headers: { ...headers, 'Content-Type': 'image/webp', 'Content-Length': String(tile.bytes.length) },
  });
}

/** Some older cards omit one vendor wrapper directory. Accept only a unique suffix match. */
async function safeSourceFile(
  root: string,
  path: string | undefined,
  allowInspirationAudio = false,
): Promise<MediaFile | undefined> {
  if (!path) return;
  const match = /^((?:packs|inspiration)\/[a-z0-9][a-z0-9-]*\/[^/]+\/extracted)\/(.+)$/.exec(path);
  if (!match || match[1]!.split('/').includes('..') || match[2]!.split('/').includes('..')) return;
  if (match[1]!.startsWith('inspiration/') && !allowInspirationAudio) return;
  try {
    const base = await realpath(root);
    const extracted = join(base, match[1]!);
    const [info, resolved] = await Promise.all([lstat(extracted), realpath(extracted)]);
    const within = relative(base, resolved);
    if (!info.isDirectory() || info.isSymbolicLink() || within.startsWith('..') || isAbsolute(within)) return;
    const contained = (file: MediaFile | undefined) => {
      if (!file) return undefined;
      const local = relative(resolved, file.path);
      return local.startsWith('..') || isAbsolute(local) ? undefined : file;
    };
    const direct = contained(await safeMediaFile(root, path));
    if (direct) return direct;
    const entries = await readdir(resolved, { recursive: true });
    const matches = entries.filter((entry) => entry === match[2] || entry.endsWith(`/${match[2]}`));
    if (matches.length !== 1) return;
    return contained(await safeMediaFile(root, join(match[1]!, matches[0]!)));
  } catch {
    return;
  }
}

export async function safeMediaFile(root: string, path: string | undefined): Promise<MediaFile | undefined> {
  if (!path || isAbsolute(path) || path.split(/[\\/]/).includes('..')) return;
  const mime = MIME[extname(path).toLowerCase()];
  if (!mime) return;
  try {
    const base = await realpath(root);
    const candidate = join(base, path);
    const [info, resolved] = await Promise.all([lstat(candidate), realpath(candidate)]);
    const within = relative(base, resolved);
    if (!info.isFile() || info.isSymbolicLink() || within.startsWith('..') || isAbsolute(within)) return;
    return { path: resolved, bytes: (await stat(resolved)).size, mime };
  } catch {
    return;
  }
}

async function isPrivateMapThumbnail(root: string, declared: string, file: MediaFile): Promise<boolean> {
  try {
    const base = await realpath(root);
    return file.path === join(base, declared) && (await stat(file.path)).nlink === 1;
  } catch {
    return false;
  }
}

async function atlasSource(
  root: string,
  id: string,
  cards: NonNullable<CatalogIndex['atlas']>['cards'],
): Promise<{ input: ThumbnailSource } | undefined> {
  if (!isAtlasSpriteId(id)) return;
  const card = cardById(root, cards, id);
  const collection = card?.collection ? cards.collections[card.collection] : undefined;
  if (
    !card ||
    !card.resolved.rights.uses.length ||
    card.status === 'quarantined' ||
    card.status === 'rejected' ||
    collection?.status === 'quarantined' ||
    collection?.status === 'rejected'
  )
    return;
  try {
    const base = await realpath(root);
    const extracted = atlasExtractedRoot(base);
    if ((await realpath(extracted)) !== extracted) return;
    const identity = [id, extracted];
    for (const name of ['tokens.npy', 'palette.npy']) {
      const path = join(extracted, name);
      const [info, resolved] = await Promise.all([lstat(path), realpath(path)]);
      if (!info.isFile() || info.isSymbolicLink() || resolved !== path) return;
      identity.push([name, info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join(':'));
    }
    const row = Number(id.slice(id.lastIndexOf('/') + 1, id.lastIndexOf('@')));
    return {
      input: {
        identity: identity.join('\0'),
        async load() {
          const pixels = readAtlasRgba(extracted, row);
          return sharp(pixels, { raw: { width: 16, height: 16, channels: 4 } })
            .png()
            .toBuffer();
        },
      },
    };
  } catch {
    return;
  }
}

async function atlasThumbnail(
  root: string,
  id: string,
  cards: NonNullable<CatalogIndex['atlas']>['cards'],
): Promise<Response | undefined> {
  const atlas = await atlasSource(root, id, cards);
  if (!atlas || typeof atlas.input !== 'object' || Buffer.isBuffer(atlas.input)) return;
  try {
    const png = await atlas.input.load();
    return new Response(new Uint8Array(png), {
      headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=300' },
    });
  } catch {
    return;
  }
}

/** Resolve the same rights-checked media for playback and derived previews. */
export async function resolveCatalogMediaFile(
  assetsRoot: string,
  catalogue: CatalogSource,
  id: string,
  role: string,
): Promise<MediaFile | undefined> {
  const recovered = catalogue.snapshot?.media(id) ?? catalogue.recovered.get(id);
  const clipThumb = /^clip-thumb-(0|[1-9]\d*)$/.exec(role);
  const sourceFile = /^source-file-(0|[1-9]\d*)$/.exec(role);
  let file: MediaFile | undefined;
  if (recovered?.rights.uses.length) {
    if (clipThumb && !recovered.rights.uses.includes('in-game') && !recovered.sourcePath) return undefined;
    const path =
      role === 'source' && recovered.rights.uses.includes('in-game')
        ? recovered.sourcePath
        : sourceFile && recovered.rights.uses.includes('in-game')
          ? recovered.sourceFiles?.[Number(sourceFile[1])]
          : clipThumb
            ? recovered.clipThumbs?.[Number(clipThumb[1])]
            : PREVIEWS.has(role)
              ? recovered.previews[role as Exclude<CatalogMediaRole, 'source'>]
              : undefined;
    const inspirationAudio = role === 'source' && !!path && MIME[extname(path).toLowerCase()]?.startsWith('audio/');
    file =
      role === 'source' || sourceFile
        ? await safeSourceFile(assetsRoot, path, inspirationAudio)
        : await safeMediaFile(assetsRoot, path);
    if (file && clipThumb && path) {
      const match = /^packs\/([a-z0-9][a-z0-9-]*)\//.exec(path);
      try {
        if (!match) throw new Error('Invalid pack path');
        const base = await realpath(assetsRoot);
        const expectedPack = join(base, 'packs', match[1]!);
        const pack = await realpath(expectedPack);
        const withinPack = relative(pack, file.path);
        const info = await stat(file.path);
        if (pack !== expectedPack || withinPack.startsWith('..') || isAbsolute(withinPack) || info.nlink !== 1)
          file = undefined;
      } catch {
        file = undefined;
      }
    }
    if (file && role !== 'source' && !recovered.rights.uses.includes('in-game') && recovered.sourcePath) {
      if (
        role === 'thumb' &&
        path &&
        PRIVATE_MAP_THUMB.test(path) &&
        recovered.sourcePath.startsWith('inspiration/') &&
        recovered.rights.uses.includes('vision-input') &&
        recovered.rights.audience === 'private' &&
        recovered.rights.redistribution === 'none'
      ) {
        const asset = catalogue.snapshot?.asset(id) ?? catalogue.assets.find((entry) => entry.id === id);
        // The thumbnail can be displayed privately without ever opening the map original from the catalogue.
        if (
          asset?.kind === 'map' &&
          asset.cardType !== 'collection' &&
          recovered.sourcePath.startsWith(`inspiration/${asset.pack.id}/`) &&
          (await isPrivateMapThumbnail(assetsRoot, path, file))
        )
          return file;
      }
      const source = await safeSourceFile(assetsRoot, recovered.sourcePath);
      if (!source) file = undefined;
      else {
        const [previewStat, sourceStat] = await Promise.all([stat(file.path), stat(source.path)]).catch(() => []);
        if (!previewStat || !sourceStat || (previewStat.dev === sourceStat.dev && previewStat.ino === sourceStat.ino))
          file = undefined;
      }
    }
  }
  return file;
}

/** Whether a role serves an original: a source file itself, or a preview that is no more than that file again. */
async function isOriginal(
  root: string,
  card: ReturnType<CatalogSource['recovered']['get']>,
  role: string,
  file: MediaFile,
): Promise<boolean> {
  if (role === 'source' || role.startsWith('source-file-')) return true;
  const served = await stat(file.path);
  for (const path of [card?.sourcePath, ...(card?.sourceFiles ?? [])]) {
    const source = await safeSourceFile(root, path, true);
    const original = source && (await stat(source.path).catch(() => undefined));
    if (original && original.dev === served.dev && original.ino === served.ino) return true;
  }
  return false;
}

/** Resolve exactly the same rights-checked preview for prewarming and live tile requests. */
export async function tileSource(
  root: string,
  catalogue: CatalogSource,
  id: string,
): Promise<{ input: ThumbnailSource; role: string } | undefined> {
  if (catalogue.atlas?.cards) {
    const atlas = await atlasSource(root, id, catalogue.atlas.cards);
    if (atlas) return { ...atlas, role: 'thumb' };
  }
  const recovered = catalogue.snapshot?.media(id) ?? catalogue.recovered.get(id);
  if (!recovered?.rights.uses.length) return;
  for (const role of ['thumb', 'specimen', 'diorama', 'sheet'] as const) {
    if (!recovered.previews[role]) continue;
    const file = await resolveCatalogMediaFile(root, catalogue, id, role);
    if (file && RASTER.has(file.mime)) return { input: file.path, role };
  }
  // A 2D card without a preview is its own picture: tile the in-game source on the host, never send it (#3443).
  const sourceMime = recovered.sourcePath && MIME[extname(recovered.sourcePath).toLowerCase()];
  if (!sourceMime || !RASTER.has(sourceMime)) return;
  const file = await resolveCatalogMediaFile(root, catalogue, id, 'source');
  if (file && RASTER.has(file.mime)) return { input: file.path, role: 'source' };
}

export function catalogMediaRoutes(
  assetsRoot: string | undefined,
  index: () => Promise<CatalogSource | undefined>,
  capability?: () => Promise<boolean>,
): Hono<ApiBindings> {
  // The original files of an asset (#4694) are served beside its previews.
  return catalogAssetFileRoutes(assetsRoot).get('/assets/:id/media/:role', async (c) => {
    const { agent } = requirePrincipal(c, ['user']);
    if (!assetsRoot) return c.json({ error: 'not_found' }, 404);
    const catalogue = await index().catch(() => undefined);
    if (!catalogue) return c.json({ error: 'catalog_unavailable' }, 503);
    const cards = catalogue?.atlas?.cards;
    if (!cards) return c.json({ error: 'not_found' }, 404);
    const role = c.req.param('role');
    const isTile = role === 'tile' || /^tile-[a-f0-9]{64}$/.test(role);
    if (isTile) {
      const source = await tileSource(assetsRoot, catalogue, c.req.param('id'));
      if (!source) return c.json({ error: 'not_found' }, 404);
      const { commitInternalUrl, commitServiceToken } = c.get('deps').config;
      return tileResponse(
        assetsRoot,
        source.input,
        role,
        c.req.url,
        c.req.header('if-none-match'),
        c.req.query('pixel') === '1',
        capability ?? (() => supportsPrivateTiles(commitInternalUrl, commitServiceToken)),
        c.req.raw.signal,
      ).catch(() => {
        if (c.req.raw.signal.aborted) return new Response(null, { status: 499 });
        // Only a preview may stand in for a tile; an original never reaches the catalogue (#3443).
        if (role !== 'tile' || source.role === 'source') return c.json({ error: 'not_found' }, 404);
        const location = new URL(c.req.url);
        location.pathname = location.pathname.replace(/\/tile(?:-[a-f0-9]{64})?$/, `/${source.role}`);
        return new Response(null, {
          status: 302,
          headers: { Location: location.pathname, 'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization' },
        });
      });
    }
    if (role === 'thumb') {
      const thumbnail = await atlasThumbnail(assetsRoot, c.req.param('id'), cards);
      if (thumbnail) return thumbnail;
    }
    const file = await resolveCatalogMediaFile(assetsRoot, catalogue, c.req.param('id'), role);
    if (!file) return c.json({ error: 'not_found' }, 404);
    const card = catalogue.snapshot?.media(c.req.param('id')) ?? catalogue.recovered.get(c.req.param('id'));
    // The catalogue lists no quarantined or rejected asset, so its status is not asked here. A preview is compared with
    // the source only for an agent: a person sees both on the app's screens.
    if ((agent || role.startsWith('source')) && (await isOriginal(assetsRoot, card, role, file)))
      requireOriginal(c, { redistribution: card?.rights.redistribution }, true);
    return streamMedia(file, c.req.header('range'));
  });
}
