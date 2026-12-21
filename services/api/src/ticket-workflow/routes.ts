import { Hono } from 'hono';

import type { ApiBindings } from '../app/types.js';
import { HttpError } from '../app/errors.js';
import { readTicketModel, writeTicketModel } from './model.js';
import { matchesTicket, scopedTicket } from './scope.js';
import { projectWorkflow } from './project.js';
import { originalRequest } from './request.js';
import { readTicketStills } from './stills.js';

export const prefix = '/api/v1';
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

export default new Hono<ApiBindings>()
  .get('/games/:gameId/tickets/:ticket/workflow', async (c) => {
    const { game, deps, ticket, project } = await scopedTicket(c);
    if (!project) return c.json({ workflow: null });
    const read = await deps
      .aiurClientForGame(game.id)
      .then((client) => client.workflow(ticket, project, AbortSignal.timeout(10_000)))
      .catch(() => {
        throw new HttpError(503, 'workflow_unavailable');
      });
    if (read && (read.ticket.identifier !== ticket || !matchesTicket(read.ticket.url, project, ticket)))
      throw new HttpError(503, 'workflow_unavailable');
    return c.json({
      workflow: read ? { ...projectWorkflow(read), request: originalRequest(deps.db, game.id, project, ticket) } : null,
    });
  })
  .get('/games/:gameId/tickets/:ticket/timeline', async (c) => {
    const { game, deps, ticket, project } = await scopedTicket(c);
    const read = await deps
      .aiurClientForGame(game.id)
      .then((client) => client.ticketDetail(ticket, AbortSignal.timeout(10_000), project ? { project } : undefined))
      .catch(() => {
        throw new HttpError(503, 'ticket_detail_unavailable');
      });
    if (read.identifier !== ticket || (project && !matchesTicket(read.url, project, ticket)))
      throw new HttpError(503, 'ticket_detail_unavailable');
    return c.json({
      timeline: read.timeline.flatMap(({ at, kind, label, detail }) =>
        at === null || !Number.isFinite(Date.parse(at))
          ? []
          : [{ at, kind, label: text(label), quote: text(detail?.quote) }],
      ),
    });
  })
  .get('/games/:gameId/tickets/:ticket/stills', async (c) => c.json(await readTicketStills(c)))
  .get('/games/:gameId/tickets/:ticket/model', async (c) => c.json(await readTicketModel(c)))
  .put('/games/:gameId/tickets/:ticket/model', async (c) => c.json(await writeTicketModel(c)));
