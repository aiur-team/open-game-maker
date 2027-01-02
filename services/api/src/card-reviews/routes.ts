import { Hono } from 'hono';

import { HttpError } from '../app/errors.js';
import { AIUR_OFF, aiurOff } from '../app/aiur-switch.js';
import { resourceOrigin } from '../app/browser-origins.js';
import type { ApiBindings } from '../app/types.js';
import { requireCommandOwner } from '../commands/owner.js';
import { answerCard, askForCardMedia, findCard, listCardCommands } from './commands.js';
import { cardConversation, cardTicket, postCardMessage } from './conversation.js';
import { dismissCard, undoCardDismissal } from './dismissal.js';

export const prefix = '/api/v1';

// The relay's review cards (#3441) ride on the core Command routes the Tasks and Reviews screens already call. This
// context mounts before `commands`, so its middleware sees each request first and passes on everything that is not a
// card: aiur's own Commands keep their handlers.
export default new Hono<ApiBindings>()
  .use('/me/core-commands', async (c, next) => {
    const deps = c.get('deps');
    if (c.req.method !== 'GET' || !aiurOff(deps)) return next();
    requireCommandOwner(c);
    const cards = await listCardCommands(deps, resourceOrigin(deps.config, c.req.raw));
    return c.json({ commands: cards.commands, targets: [], targetsUnavailable: cards.incomplete, ...AIUR_OFF });
  })
  .use('/core/commands/:id/answer', async (c, next) => {
    if (c.req.method !== 'POST') return next();
    requireCommandOwner(c);
    const found = await findCard(c.get('deps'), c.req.param('id'));
    if (!found) return next();
    if (found.state === 'dismissed') throw new HttpError(409, 'command_dismissed');
    // Already delivered: a repeated send (a double tap, a lost reply) gets the same answer and posts nothing.
    return found.state === 'answered' ? c.json({ delivered: true }) : answerCard(c, found.card);
  })
  .use('/core/commands/:id/dismiss', async (c, next) => {
    if (c.req.method !== 'POST') return next();
    requireCommandOwner(c);
    const found = await findCard(c.get('deps'), c.req.param('id'));
    if (!found) return next();
    if (found.state !== 'open') throw new HttpError(409, 'command_dismissed');
    return c.json(dismissCard(c.get('deps'), found.card));
  })
  .use('/core/inbox-dismissals/:id', async (c, next) => {
    if (c.req.method !== 'DELETE') return next();
    requireCommandOwner(c);
    return undoCardDismissal(c.get('deps'), c.req.param('id')) ? c.json({ status: 'restored' }) : next();
  })
  .use('/core/commands/:id/missing-media', async (c, next) => {
    if (c.req.method !== 'POST') return next();
    requireCommandOwner(c);
    const found = await findCard(c.get('deps'), c.req.param('id'));
    if (!found) return next();
    if (found.state !== 'open') throw new HttpError(409, 'command_changed');
    await askForCardMedia(c.get('deps'), found.card);
    return c.json({ status: 'asked' });
  })
  // With aiur off, a card ticket's conversation is the delivered messages and the worker's run history.
  .use('/core/tickets/:ticket/conversation', async (c, next) => {
    const deps = c.get('deps');
    if (!aiurOff(deps) || !['GET', 'POST'].includes(c.req.method)) return next();
    requireCommandOwner(c);
    const ref = await cardTicket(deps, c.req.param('ticket'));
    if (!ref) return next();
    return c.req.method === 'GET' ? c.json(await cardConversation(c, ref)) : postCardMessage(c, ref);
  });
