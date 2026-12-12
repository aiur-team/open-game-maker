import { SupportedGamesCatalog } from '@ogm/contracts';
import { Hono } from 'hono';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { supportedGamesCatalog } from './catalog.js';

/** Validate the complete catalog before mounting so malformed entries cannot be advertised. */
export function createSupportedGamesRoutes(data: unknown): Hono<ApiBindings> {
  const catalog = SupportedGamesCatalog.parse(data);
  return new Hono<ApiBindings>()
    .use('*', async (c, next) => {
      c.header('Cache-Control', 'no-store');
      await next();
    })
    .get('/', (c) => {
      requirePrincipal(c, ['user']);
      return c.json(catalog);
    })
    .get('/:id', (c) => {
      requirePrincipal(c, ['user']);
      const game = catalog.games.find((entry) => entry.id === c.req.param('id'));
      if (!game) throw new HttpError(404, 'supported_game_not_found');
      return c.json({ game });
    });
}

export default createSupportedGamesRoutes(supportedGamesCatalog);
