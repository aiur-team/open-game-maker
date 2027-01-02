import { readFile, stat } from 'node:fs/promises';
import { extname } from 'node:path';
import type { Principal } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { blobPath, buildDir, resolveFile } from '@ogm/games-host/layout';
import { and, eq, inArray } from 'drizzle-orm';
import { actorFromPrincipal } from '../accounts/actor.js';
import type { AppDeps } from '../app/types.js';
import { HttpError } from '../app/errors.js';
import { publishedBuilds } from '../artifacts/published.js';
import { mayFork } from '../forks/forkable.js';
import { mapImagePaths, type DisplayImage } from '../builds/display-images.js';
import { findGame, findVisibleGame, mayReachTestGame } from './games.js';
import { restrictedAssets } from './listing.js';
import { gameMedia, gameMediaBuilds } from './media.js';
import { isCardUrl } from './published-card.js';

type Media = {
  logoUrl?: string;
  logoInArt?: boolean;
  coverUrl?: string;
  logoImage?: DisplayImage;
  coverImage?: DisplayImage;
  tagline?: string;
  tags?: string[];
  choices?: { genre: string[] };
};

type TrailerMedia = { trailerUrl?: string } | undefined;
type TestedBuilds = ReadonlyMap<string, string>;

/** Read trailer candidate status once for a whole games list. */
export function testedTrailerBuilds(deps: AppDeps, media: TrailerMedia[]): TestedBuilds {
  const ids = [
    ...new Set(
      media.flatMap((item) => {
        const match = /\/([A-Za-z0-9_-]+)\/media\/trailer-landscape\.mp4$/u.exec(item?.trailerUrl ?? '');
        return match ? [match[1]!] : [];
      }),
    ),
  ];
  const tested = new Map<string, string>();
  for (let index = 0; index < ids.length; index += 500) {
    const builds = deps.db
      .select({ id: schema.builds.id, gameId: schema.builds.gameId })
      .from(schema.builds)
      .where(
        and(
          inArray(schema.builds.id, ids.slice(index, index + 500)),
          eq(schema.builds.status, 'tested'),
          eq(schema.builds.artifact, 'present'),
        ),
      )
      .all();
    for (const build of builds) tested.set(build.id, build.gameId);
  }
  return tested;
}

function testedTrailerUrl(
  deps: AppDeps,
  gameId: string,
  media: TrailerMedia,
  prefix: string,
  tested?: TestedBuilds,
): string | undefined {
  const rawUrl = media?.trailerUrl;
  if (rawUrl && isCardUrl(rawUrl)) return rawUrl;
  const url =
    deps.config.publicApiOrigin && rawUrl?.startsWith(`${deps.config.publicApiOrigin}/api/`)
      ? rawUrl.slice(deps.config.publicApiOrigin.length)
      : rawUrl;
  if (!url?.startsWith(prefix)) return undefined;
  const match = /^([A-Za-z0-9_-]+)\/media\/trailer-landscape\.mp4$/u.exec(url.slice(prefix.length));
  if (!match) return undefined;
  const build = tested
    ? tested.get(match[1]!) === gameId
    : deps.db
        .select({ id: schema.builds.id })
        .from(schema.builds)
        .where(
          and(
            eq(schema.builds.id, match[1]!),
            eq(schema.builds.gameId, gameId),
            eq(schema.builds.status, 'tested'),
            eq(schema.builds.artifact, 'present'),
          ),
        )
        .get();
  return build
    ? `/api/v1/artifacts/media/d/${encodeURIComponent(gameId)}/${match[1]}/media/trailer-landscape.mp4`
    : undefined;
}

/** Convert the selected card build's trailer to the session-protected media path. */
export function cardTrailerUrl(
  deps: AppDeps,
  gameId: string,
  media: TrailerMedia,
  tested?: TestedBuilds,
): string | undefined {
  return testedTrailerUrl(
    deps,
    gameId,
    media,
    `${deps.config.gamesOrigin.replace(/\/$/u, '')}/g/${encodeURIComponent(gameId)}/`,
    tested,
  );
}

/** Preserve a viewer's own tested draft trailer when the card build does not have one. */
export function viewerTrailerUrl(
  deps: AppDeps,
  gameId: string,
  media: TrailerMedia,
  tested?: TestedBuilds,
): string | undefined {
  return testedTrailerUrl(deps, gameId, media, `/api/v1/artifacts/media/d/${encodeURIComponent(gameId)}/`, tested);
}

function cardUrls(media: Media): string[] {
  return [
    media.logoUrl,
    media.coverUrl,
    ...[media.logoImage, media.coverImage].flatMap((image) =>
      image ? Object.values(image.sources).flatMap((entries) => entries.map((entry) => entry.path)) : [],
    ),
  ].filter((url): url is string => typeof url === 'string');
}

function cardPath(gameId: string, url: string): string {
  return `/api/v1/games/${encodeURIComponent(gameId)}/card-image/${Buffer.from(url).toString('base64url')}`;
}

/** Coming-soon artwork exposes only the images selected for the card, including shared display variants. */
export async function isSelectedCardImage(
  deps: AppDeps,
  gameId: string,
  buildId: string,
  file: string,
  principal: Principal,
): Promise<boolean> {
  const selection = () => {
    const game = findGame(deps.db, gameId);
    if (game.delistedAt !== null || game.releaseState !== 'coming_soon' || !canViewTestCard(deps, game, principal))
      return undefined;
    const [selected] = gameMediaBuilds(deps, [gameId]);
    return selected?.buildId === buildId ? selected : undefined;
  };
  const selected = selection();
  if (!selected || !/\.(?:png|webp|avif)$/u.test(file)) return false;
  const media = (await gameMedia(deps, [gameId], undefined, undefined, [selected])).get(gameId);
  if (!media || !selection()) return false;
  const origin = deps.config.gamesOrigin.replace(/\/$/u, '');
  const path = file.startsWith('a/') ? file : `g/${gameId}/${buildId}/${file}`;
  const url = `${origin}/${path}`;
  if (!cardUrls(media).includes(url)) return false;
  await resolveCardImage(deps, gameId, buildId, url, principal);
  return !!selection();
}

/** Expose only card artwork; build files and all other game media still require host authorization. */
export function publicCardMedia(gameId: string, media: Media | undefined, apiOrigin = ''): Media | undefined {
  if (!media) return undefined;
  const browserPath = (url: string) => (isCardUrl(url) ? url : apiOrigin + cardPath(gameId, url));
  const safe = (url: string | undefined) =>
    url && /\.(?:png|webp|avif)$/u.test(new URL(url).pathname) ? browserPath(url) : undefined;
  const image = (value: Media['logoImage']) => value && mapImagePaths(value, browserPath);
  const logoImage = image(media.logoImage);
  const coverImage = image(media.coverImage);
  return {
    ...(media.logoInArt !== undefined ? { logoInArt: media.logoInArt } : {}),
    ...(safe(media.logoUrl) || logoImage ? { logoUrl: safe(media.logoUrl) ?? logoImage!.sources.png[0]?.path } : {}),
    ...(safe(media.coverUrl) || coverImage
      ? { coverUrl: safe(media.coverUrl) ?? coverImage!.sources.png[0]?.path }
      : {}),
    ...(logoImage ? { logoImage } : {}),
    ...(coverImage ? { coverImage } : {}),
    ...(media.tagline ? { tagline: media.tagline } : {}),
    ...(media.tags ? { tags: media.tags } : {}),
    ...(media.choices ? { choices: media.choices } : {}),
  };
}

/** A private game's card shows its published build, never a draft; every other card keeps its usual build. */
export function cardBuilds(deps: AppDeps, games: ReturnType<typeof findGame>[]) {
  const published = games.filter((game) => game.visibility === 'private' && game.releaseState !== 'coming_soon');
  const usual = games.filter((game) => !published.includes(game)).map((game) => game.id);
  const builds = new Map(published.length ? publishedBuilds(deps).map((row) => [row.game_id, row.build_id]) : []);
  return [
    ...gameMediaBuilds(deps, usual),
    ...published.map((game) => ({
      gameId: game.id,
      draftBuildId: null,
      buildId: builds.get(game.id) ?? null,
    })),
  ];
}

function canViewTestCard(deps: AppDeps, game: ReturnType<typeof findGame>, principal: Principal): boolean {
  return !game.test || (principal.kind === 'user' && mayReachTestGame(deps.db, game, actorFromPrincipal(principal)));
}

function canViewRestrictedCard(deps: AppDeps, gameId: string, principal: Principal): boolean {
  if (principal.kind !== 'user') return false;
  if (mayFork(deps, findGame(deps.db, gameId), actorFromPrincipal(principal))) return true;
  try {
    findVisibleGame(deps.db, gameId, actorFromPrincipal(principal));
    return true;
  } catch (error) {
    if (!(error instanceof HttpError) || (error.status !== 403 && error.status !== 404)) throw error;
    return false;
  }
}

export async function readPublicCardImage(
  deps: AppDeps,
  gameId: string,
  token: string,
  principal: Principal,
): Promise<{ bytes: Buffer; type: string }> {
  const game = findGame(deps.db, gameId);
  const forkable = principal.kind === 'user' && mayFork(deps, game, actorFromPrincipal(principal));
  if (
    game.delistedAt !== null ||
    (game.releaseState !== 'coming_soon' && !forkable) ||
    !canViewTestCard(deps, game, principal) ||
    !/^[A-Za-z0-9_-]{1,2048}$/u.test(token)
  )
    throw new HttpError(404, 'image_not_found');
  const [selected] = cardBuilds(deps, [game]);
  if (!selected?.buildId) throw new HttpError(404, 'image_not_found');
  const { buildId } = selected;
  const media = (await gameMedia(deps, [gameId], undefined, undefined, [selected])).get(gameId);
  const url = Buffer.from(token, 'base64url').toString('utf8');
  if (!media || !cardUrls(media).includes(url)) throw new HttpError(404, 'image_not_found');
  const { path, type } = await resolveCardImage(deps, gameId, buildId, url, principal);
  return {
    bytes: await readFile(path).catch(() => {
      throw new HttpError(404, 'image_not_found');
    }),
    type,
  };
}

async function resolveCardImage(
  deps: AppDeps,
  gameId: string,
  buildId: string,
  url: string,
  principal: Principal,
): Promise<{ path: string; type: string }> {
  const parsed = new URL(url);
  if (parsed.origin !== new URL(deps.config.gamesOrigin).origin) throw new HttpError(404, 'image_not_found');
  const extension = extname(parsed.pathname);
  const type = ({ '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif' } as Record<string, string>)[
    extension
  ];
  if (!type) throw new HttpError(404, 'image_not_found');
  const parts = parsed.pathname.split('/');
  let path: string | null = null;
  try {
    const directory = buildDir(deps.config.gamesRoot, gameId, buildId);
    // Card variants have no per-file rights record. Use the build that selected this URL, including shared blobs.
    if (!canViewRestrictedCard(deps, gameId, principal) && restrictedAssets(directory, 'anonymous').length)
      throw new HttpError(404, 'image_not_found');
    if (parts.length === 3 && parts[1] === 'a' && parts[2]) path = blobPath(deps.config.gamesRoot, parts[2]);
    if (parts.length >= 5 && parts[1] === 'g' && parts[2] === gameId && parts[3] === buildId) {
      path = await resolveFile(directory, parts.slice(4).join('/'));
    }
    if (!path) throw new Error('invalid path');
    const info = await stat(path);
    if (!info.isFile() || info.size > 16 * 1024 * 1024) throw new Error('invalid image');
    return { path, type };
  } catch {
    throw new HttpError(404, 'image_not_found');
  }
}
