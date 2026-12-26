import { shortLinkPath, ShortLinkTargetSchema } from '@ogm/contracts';
import { Hono } from 'hono';

import { actorFromPrincipal } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { createRateLimiter } from '../auth/rate-limit.js';
import { parseBody } from '../app/validate.js';
import { findVisibleGame } from '../games/games.js';
import { requirePlayLink } from '../games/play-link.js';
import { buildOfCode } from './builds.js';
import { createGuessLimit } from './guess-limit.js';
import { codeForLink, linkOf, linkOfCode } from './links.js';

export const prefix = '/api/v1';

/** New links in an hour for one account: each keeps a row, and a moment has one for every seed. */
const NEW_LINKS_AN_HOUR = 200;
type Limits = Record<'builds' | 'links', ReturnType<typeof createGuessLimit>> & {
  made: ReturnType<typeof createRateLimiter>;
};
const limits = new WeakMap<AppDeps, Limits>();

export function setup(deps: AppDeps): void {
  limits.set(deps, {
    builds: createGuessLimit(),
    links: createGuessLimit(),
    made: createRateLimiter(NEW_LINKS_AN_HOUR),
  });
}

export default new Hono<ApiBindings>()
  /** Names the build behind `/<game>/build/<code>`. The page then opens it as `?build=` does, with that link's checks. */
  .get('/games/resolve/:ref/builds/:code', (c) => {
    const deps = c.get('deps');
    const { game, userId } = requirePlayLink(c, c.req.param('ref'));
    const buildId = limits
      .get(deps)!
      .builds(c, userId, () => buildOfCode(deps, game.id, c.req.param('code')), new HttpError(404, 'build_not_found'));
    c.header('cache-control', 'no-store');
    return c.json({ gameId: game.id, buildId });
  })
  /** Only somebody who can open the page may make a short link to it. */
  .post('/short-links', async (c) => {
    const deps = c.get('deps');
    const target = await parseBody(c, ShortLinkTargetSchema);
    const principal = requirePrincipal(c, ['user']);
    if (target.kind === 'snapshot') requirePlayLink(c, target.gameId);
    else if (principal.capability !== 'creator') throw new HttpError(403, 'forbidden');
    const link = linkOf(deps, target);
    if (target.kind === 'task' && link.gameId) findVisibleGame(deps.db, link.gameId, actorFromPrincipal(principal));
    if (!limits.get(deps)!.made(principal.userId)) throw new HttpError(429, 'rate_limited');
    c.header('cache-control', 'no-store');
    return c.json({ path: shortLinkPath(codeForLink(deps, link)) }, 201);
  })
  /** Names the page behind `/s/<code>`. It gives no access: that page checks who opens it. */
  .get('/short-links/:code', (c) => {
    const deps = c.get('deps');
    const { userId } = requirePrincipal(c, ['user']);
    const { path } = limits
      .get(deps)!
      .links(c, userId, () => linkOfCode(deps, c.req.param('code')), new HttpError(404, 'link_not_found'));
    c.header('cache-control', 'no-store');
    return c.json({ path });
  });
