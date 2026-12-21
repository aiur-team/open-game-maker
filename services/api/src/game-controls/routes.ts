import { Hono } from 'hono';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { authorizedGameById } from '../games/authorize.js';
import { gameControls } from './controls.js';

export const prefix = '/api/v1/games';

// The controller editor copies another game's touch layout from the build this viewer would play.
const routes = new Hono<ApiBindings>().get('/:id/controls', async (c) => {
  c.header('Cache-Control', 'no-store');
  const game = authorizedGameById(c, 'game.play', c.req.param('id'));
  const inputs = await gameControls(c.get('deps'), game, requirePrincipal(c, ['user']));
  if (!inputs) throw new HttpError(404, 'controls_not_found');
  return c.json({ inputs });
});

export default routes;
