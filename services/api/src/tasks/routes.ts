import { Hono } from 'hono';
import { resourceOrigin } from '../app/browser-origins.js';
import type { ApiBindings } from '../app/types.js';
import { requireCommandOwner } from '../commands/owner.js';
import { listTasks } from './list.js';

export const prefix = '/api/v1';
export default new Hono<ApiBindings>().get('/me/tasks', async (c) => {
  const user = requireCommandOwner(c);
  const deps = c.get('deps');
  const page = await listTasks(deps, user, resourceOrigin(deps.config, c.req.raw));
  const gameId = c.req.query('gameId');
  return c.json(
    gameId
      ? {
          ...page,
          tasks: page.tasks.filter(({ identity }) => identity.source === 'game' && identity.game_id === gameId),
        }
      : page,
  );
});
