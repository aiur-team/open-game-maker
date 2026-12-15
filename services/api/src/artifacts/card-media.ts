import type { Principal } from '@ogm/contracts';
import { Hono, type Context } from 'hono';
import { principalMiddleware } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import type { DisplayImage } from '../builds/display-images.js';
import { authorizedGrant } from './authorized-grant.js';
import { authorizedCardTrailer } from './card-trailer.js';
import { issueMediaGrant, readMediaGrant } from './session-grants.js';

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
export function directCardMedia<T extends CardMedia>(c: Context<ApiBindings>, game: T): T {
  const deps = c.get('deps');
  const principal = c.get('principal');
  const session = c.get('sessionId');
  if (principal.kind !== 'user' || !session) return game;
  const origin = deps.config.gamesOrigin.replace(/\/$/u, '');
  const tokens = new Map<string, string>();
  const direct = (url: string): string => {
    const [, gameId, buildId, file] = PROXIED.exec(url) ?? [];
    if (gameId !== game.id || !buildId || !file) return url;
    let token = tokens.get(buildId);
    if (!token) tokens.set(buildId, (token = issueMediaGrant(deps, session, principal.userId, gameId, buildId)));
    return `${origin}/m/${gameId}/${buildId}/${token}/${file}`;
  };
  const image = (value: DisplayImage): DisplayImage => ({
    ...value,
    sources: Object.fromEntries(
      Object.entries(value.sources).map(([format, entries]) => [
        format,
        entries.map((entry) => ({ ...entry, path: direct(entry.path) })),
      ]),
    ) as DisplayImage['sources'],
  });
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

export function directCardJson(c: Context<ApiBindings>, game: CardMedia & Record<string, unknown>): Response {
  return c.json(directCardMedia(c, game));
}

async function sessionPrincipal(deps: AppDeps, headers: Headers): Promise<Principal | null> {
  let principal: Principal | null = null;
  const app = new Hono<ApiBindings>();
  app.use(async (c, next) => {
    c.set('deps', deps);
    await next();
  });
  app.use(principalMiddleware());
  app.get('/', (c) => {
    principal = c.get('principal');
    return c.body(null);
  });
  await app.request('http://127.0.0.1/', { headers });
  return principal;
}

/** The games host asks this on every direct media request: the same rule the /api media proxy applies. */
export async function allowsCardMedia(
  deps: AppDeps,
  request: { gameId: string; buildId: string; media: string; file: string },
): Promise<boolean> {
  const { gameId, buildId, media, file } = request;
  const grant = readMediaGrant(deps, media, gameId, buildId);
  if (!grant) return false;
  const principal = await sessionPrincipal(deps, grant.headers);
  if (principal?.kind !== 'user' || principal.userId !== grant.userId) return false;
  if (await authorizedGrant(deps, principal, gameId, buildId, grant.headers)) return true;
  return file === 'media/trailer-landscape.mp4' && !!(await authorizedCardTrailer(deps, principal, gameId, buildId));
}
