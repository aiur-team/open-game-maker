import { Hono } from 'hono';

import { HttpError } from '../app/errors.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { requirePlayLink } from '../games/play-link.js';
import { buildOfCode } from './builds.js';
import { createGuessLimit } from './guess-limit.js';

export const prefix = '/api/v1';

const limits = new WeakMap<AppDeps, ReturnType<typeof createGuessLimit>>();

export function setup(deps: AppDeps): void {
  limits.set(deps, createGuessLimit());
}

/** Names the build behind `/<game>/build/<code>`. The page then opens it as `?build=` does, with that link's checks. */
export default new Hono<ApiBindings>().get('/games/resolve/:ref/builds/:code', (c) => {
  const deps = c.get('deps');
  const { game, userId } = requirePlayLink(c, c.req.param('ref'));
  const buildId = limits.get(deps)!(
    c,
    userId,
    () => buildOfCode(deps, game.id, c.req.param('code')),
    new HttpError(404, 'build_not_found'),
  );
  c.header('cache-control', 'no-store');
  return c.json({ gameId: game.id, buildId });
});
