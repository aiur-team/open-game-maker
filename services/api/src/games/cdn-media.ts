import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { extname } from 'node:path';
import { pipeline } from 'node:stream/promises';

import { loadEnv } from '@ogm/config';
import type { SlotId, ViewportId } from '@ogm/contracts';
import { buildDir, resolveFile } from '@ogm/games-host/layout';

import type { AppDeps } from '../app/types.js';
import type { DisplayImage } from '../builds/display-images.js';
import { playTokenSecret } from '../play-tokens/token.js';
import type { GameMedia } from './media.js';
import { cardAddress, cardFiles, storedCards } from './published-card.js';

const BUILD_FILE = /\/(?:d|g)\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)\/((?:media|a)\/[^"?]+)$/u;
const CARD_IMAGE = /\/api\/v1\/games\/[^/"]+\/card-image\/([A-Za-z0-9_-]+)$/u;
const HASHED = /(?:^|\/)([0-9a-f]{64}\.[a-z0-9]{1,12})$/u;

// The files of a build never change.
const names = new Map<string, Promise<string | undefined>>();

/** `<sha256>.<ext>` of a build's file. */
async function hashedName(gamesRoot: string, gameId: string, buildId: string, file: string) {
  const path = await resolveFile(buildDir(gamesRoot, gameId, buildId), file);
  if (!path) return undefined;
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return `${hash.digest('hex')}${extname(file)}`;
}

function nameOf(gamesRoot: string, url: string): Promise<string | undefined> {
  const encoded = CARD_IMAGE.exec(url)?.[1];
  const address = encoded ? Buffer.from(encoded, 'base64url').toString('utf8') : url;
  // Smaller pictures and shared files are named by their content.
  const hashed = HASHED.exec(address)?.[1];
  if (hashed) return Promise.resolve(hashed);
  const [, gameId, buildId, file] = BUILD_FILE.exec(address) ?? [];
  if (!gameId || !buildId || !file) return Promise.resolve(undefined);
  const key = `${gamesRoot}/${gameId}/${buildId}/${file}`;
  let name = names.get(key);
  if (!name) {
    name = hashedName(gamesRoot, gameId, buildId, file).catch(() => undefined);
    if (names.size >= 1000) names.clear();
    names.set(key, name);
    void name.then((found) => found ?? names.delete(key));
  }
  return name;
}

const ART = [
  'coverUrl',
  'logoUrl',
  'trailerUrl',
  'coverImage',
  'logoImage',
  'socialImageUrl',
  'slotImages',
  'loadingUrls',
  'loadingImages',
  'loadingMusicUrl',
] as const;
type Art = Pick<GameMedia, (typeof ART)[number]>;

const workerOrigin = (deps: AppDeps): string | undefined =>
  deps.config.gamesCdnOrigin ??
  loadEnv('api', { OGM_GAMES_CDN_ORIGIN: { kind: 'url', required: false } }).OGM_GAMES_CDN_ORIGIN;

/**
 * Studio: a game's pictures and trailer from the games Worker, each under its hash, so that a new build with the same
 * picture keeps its address. The caller has checked that the user may see them. A file that the Worker does not have yet
 * keeps its address on this host.
 */
export async function withCdnMedia<T extends { id: string }>(deps: AppDeps, game: T): Promise<T> {
  const { gamesRoot, production } = deps.config;
  const gamesCdnOrigin = workerOrigin(deps);
  const secret = playTokenSecret(deps);
  const card = !production && gamesCdnOrigin && secret && storedCards(deps.db, [game.id]).get(game.id);
  if (!card) return game;
  const uploaded = cardFiles(card);
  const shown = JSON.parse(card.media) as Art;
  const art = Object.fromEntries(
    Object.entries(game).filter(([key]) => (ART as readonly string[]).includes(key)),
  ) as Art;
  // A new build's smaller pictures are ready only minutes after the build: those of the same picture serve until then.
  for (const [url, image] of [
    ['coverUrl', 'coverImage'],
    ['logoUrl', 'logoImage'],
  ] as const) {
    const same = art[url] && !art[image] && shown[image] && `card/${await nameOf(gamesRoot, art[url])}` === shown[url];
    if (same) art[image] = shown[image];
  }
  const text = JSON.stringify(art);
  const found = new Map<string, string>();
  for (const [, url] of text.matchAll(/"((?:https?:\/\/|\/|card\/)[^"]+)"/gu)) {
    const name = await nameOf(gamesRoot, url!);
    if (name && uploaded.has(name)) found.set(url!, cardAddress(gamesCdnOrigin, secret, name));
  }
  return {
    ...game,
    ...(JSON.parse(
      text.replace(/"([^"]+)"/gu, (all, url: string) => (found.has(url) ? `"${found.get(url)}"` : all)),
    ) as Art),
  };
}

/** What the list needs of the art: the tile, the loading art, and one PNG for a browser without AVIF and WebP. */
export function listArt<T extends Pick<Art, 'coverImage' | 'logoImage' | 'slotImages' | 'loadingImages'>>(game: T): T {
  const image = (value: DisplayImage): DisplayImage => ({
    ...value,
    sources: { ...value.sources, png: value.sources.png.slice(0, 1) },
  });
  const { coverImage, logoImage, slotImages, loadingImages } = game;
  const slot = (id: SlotId) => {
    const shapes = Object.entries(slotImages?.[id] ?? {}) as [ViewportId, DisplayImage][];
    return shapes.length ? { [id]: Object.fromEntries(shapes.map(([shape, value]) => [shape, image(value)])) } : {};
  };
  return {
    ...game,
    ...(coverImage ? { coverImage: image(coverImage) } : {}),
    ...(logoImage ? { logoImage: image(logoImage) } : {}),
    ...(slotImages ? { slotImages: { ...slot('tile'), ...slot('loading') } } : {}),
    ...(loadingImages
      ? {
          loadingImages: {
            landscape: image(loadingImages.landscape),
            ...(loadingImages.portrait ? { portrait: image(loadingImages.portrait) } : {}),
          },
        }
      : {}),
  };
}
