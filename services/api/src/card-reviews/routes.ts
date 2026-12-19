import { Hono } from 'hono';

import { AIUR_OFF, aiurOff } from '../app/aiur-switch.js';
import { resourceOrigin } from '../app/browser-origins.js';
import type { ApiBindings } from '../app/types.js';
import { instanceOwner } from '../commands/core.js';
import { answerCard, findCard, listCardCommands } from './commands.js';

export const prefix = '/api/v1';

// The relay's review cards (#3441) ride on the core Command routes the Tasks and Reviews screens already call. This
// context mounts before `commands`, so its middleware sees each request first and passes on everything that is not a
// card: aiur's own Commands keep their handlers.
export default new Hono<ApiBindings>()
  .use('/me/core-commands', async (c, next) => {
    const deps = c.get('deps');
    if (c.req.method !== 'GET' || !aiurOff(deps)) return next();
    instanceOwner(c);
    const cards = await listCardCommands(deps, resourceOrigin(deps.config, c.req.raw));
    return c.json({ commands: cards.commands, targets: [], targetsUnavailable: cards.incomplete, ...AIUR_OFF });
  })
  .use('/core/commands/:id/answer', async (c, next) => {
    if (c.req.method !== 'POST') return next();
    instanceOwner(c);
    const found = await findCard(c.get('deps'), c.req.param('id'));
    if (!found) return next();
    // Already delivered: a repeated send (a double tap, a lost reply) gets the same answer and posts nothing.
    return found.state === 'answered' ? c.json({ delivered: true }) : answerCard(c, found.card);
  });
