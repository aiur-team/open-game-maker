import type { Context } from 'hono';
import { resolvePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { mapImagePaths, type DisplayImage } from '../builds/display-images.js';
import { listArt, withCdnMedia } from '../games/cdn-media.js';
import { isSelectedCardImage } from '../games/public-card.js';
import { authorizedGrant } from './authorized-grant.js';
import { authorizedCardTrailer } from './card-trailer.js';
import { mediaGrantIssuer, readMediaGrant } from './session-grants.js';

const PROXIED = /^\/api\/v1\/artifacts\/media\/d\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)\/((?:media|a)\/.+)$/u;

type CardMedia = {
  id: string;
  coverUrl?: string;
  logoUrl?: string;
  trailerUrl?: string;
  coverImage?: DisplayImage | undefined;
  logoImage?: DisplayImage | undefined;
  // Only the tile slot is card art; loading art stays on the proxy, where the loading layer bounds it.
  slotImages?: { tile?: Record<string, DisplayImage> } | undefined;
};

/** Point a game card's build art and trailer at the games origin, so the bytes skip the app's /api proxy. */
function directCardMedia<T extends CardMedia>(
  c: Context<ApiBindings>,
  cardBuild: string | null | undefined,
  game: T,
): T {
  const deps = c.get('deps');
  const principal = c.get('principal');
  const session = c.get('sessionId');
  if (principal.kind !== 'user' || !session) return game;
  const origin = new URL(deps.config.gamesOrigin).origin;
  const apiOrigin = deps.config.publicApiOrigin;
  const cardImagePrefix = `/api/v1/games/${encodeURIComponent(game.id)}/card-image/`;
  let issue: ReturnType<typeof mediaGrantIssuer> | undefined;
  const mediaUrl = (build: string, file: string, cardArt: boolean) => {
    issue ??= mediaGrantIssuer(deps, session, principal.userId, game.id);
    return `${origin}/m/${game.id}/${build}/${issue(build, file, cardArt)}/${file}`;
  };
  const direct = (url: string): string => {
    const path = apiOrigin && url.startsWith(`${apiOrigin}/`) ? url.slice(apiOrigin.length) : url;
    const [, gameId, buildId, file] = PROXIED.exec(path) ?? [];
    if (gameId === game.id && buildId && file) return mediaUrl(buildId, file, false);
    if (!cardBuild || !path.startsWith(cardImagePrefix)) return url;
    const source = Buffer.from(path.slice(cardImagePrefix.length), 'base64url').toString('utf8');
    const prefix = `${origin}/g/${game.id}/${cardBuild}/`;
    if (source.startsWith(prefix)) return mediaUrl(cardBuild, source.slice(prefix.length), true);
    return source.startsWith(`${origin}/a/`) ? mediaUrl(cardBuild, source.slice(origin.length + 1), true) : url;
  };
  const image = (value: DisplayImage): DisplayImage => mapImagePaths(value, direct);
  return {
    ...game,
    ...(game.coverUrl ? { coverUrl: direct(game.coverUrl) } : {}),
    ...(game.logoUrl ? { logoUrl: direct(game.logoUrl) } : {}),
    ...(game.trailerUrl ? { trailerUrl: direct(game.trailerUrl) } : {}),
    ...(game.coverImage ? { coverImage: image(game.coverImage) } : {}),
    ...(game.logoImage ? { logoImage: image(game.logoImage) } : {}),
    ...(game.slotImages?.tile
      ? {
          slotImages: {
            ...game.slotImages,
            tile: Object.fromEntries(Object.entries(game.slotImages.tile).map(([shape, art]) => [shape, image(art)])),
          },
        }
      : {}),
  };
}

/** A game of the list: its files come from the games Worker where they are there, the others straight from the games host. */
export async function listedCardMedia<T extends CardMedia & Parameters<typeof listArt>[0]>(
  c: Context<ApiBindings>,
  cardBuild: string | null | undefined,
  game: T,
): Promise<T> {
  return listArt(directCardMedia(c, cardBuild, await withCdnMedia(c.get('deps'), game)));
}

export async function directCardJson(
  c: Context<ApiBindings>,
  cardBuild: string | null | undefined,
  game: CardMedia & Record<string, unknown>,
): Promise<Response> {
  return c.json(directCardMedia(c, cardBuild, await withCdnMedia(c.get('deps'), game)));
}

/** The games host asks this on every direct media request: the same rule the /api media proxy applies. */
export async function authorizeCardMedia(
  deps: AppDeps,
  request: { gameId: string; buildId: string; media: string; file: string },
): Promise<{ allowed: boolean; selectedCardBlob?: boolean }> {
  const { gameId, buildId, media, file } = request;
  const resource = { game: gameId, build: buildId, file };
  const grant = readMediaGrant(deps, media, resource);
  if (!grant) return { allowed: false };
  const principal = await resolvePrincipal(deps, grant.headers, true);
  if (principal?.kind !== 'user' || principal.userId !== grant.userId) return { allowed: false };
  const allowed = grant.cardArt
    ? await isSelectedCardImage(deps, gameId, buildId, file, principal)
    : (await authorizedGrant(deps, principal, gameId, buildId, grant.headers)) ||
      (file === 'media/trailer-landscape.mp4' && !!(await authorizedCardTrailer(deps, principal, gameId, buildId)));
  if (!allowed || !readMediaGrant(deps, media, resource)) return { allowed: false };
  // A selected shared image can be named by a legacy display sidecar without appearing in the cache plan.
  return { allowed: true, ...(grant.cardArt && file.startsWith('a/') ? { selectedCardBlob: true } : {}) };
}
