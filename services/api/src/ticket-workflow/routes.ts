import { Hono } from 'hono';
import type { WorkRef } from '@ogm/contracts';

import { AIUR_OFF, aiurOff } from '../app/aiur-switch.js';
import type { ApiBindings } from '../app/types.js';
import { HttpError } from '../app/errors.js';
import { withTimeout, workReader } from '../worker-progress/work-view.js';
import { readTicketModel, writeTicketModel } from './model.js';
import { matchesTicket, scopedTicket } from './scope.js';
import { projectRunnerWorkflow, projectWorkflow } from './project.js';
import { originalRequest } from './request.js';
import { readTicketStills } from './stills.js';

export const prefix = '/api/v1';
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

function scopedRef(project: string, ticket: string): WorkRef {
  const issue = Number(ticket);
  if (!/^[1-9][0-9]*$/u.test(ticket) || !Number.isSafeInteger(issue)) throw new HttpError(404, 'ticket_not_found');
  return { repo: project, issue };
}

async function runnerRead<T>(read: () => Promise<T>, code: string): Promise<T> {
  try {
    return await withTimeout(read());
  } catch {
    throw new HttpError(503, code);
  }
}

export default new Hono<ApiBindings>()
  .get('/games/:gameId/tickets/:ticket/workflow', async (c) => {
    const { game, deps, ticket, project } = await scopedTicket(c);
    if (!project) return c.json({ workflow: null });
    if (aiurOff(deps)) {
      const ref = scopedRef(project, ticket);
      const runner = workReader(deps);
      // Told why there is no workflow, the tab shows the ticket's own detail, which only a runner can read (#3661).
      if (!runner?.workflow) return c.json({ workflow: null, ...(runner && AIUR_OFF) });
      const read = await runnerRead(() => runner.workflow!(ref), 'workflow_unavailable');
      if (
        read &&
        (read.ref?.issue !== ref.issue ||
          typeof read.ref.repo !== 'string' ||
          read.ref.repo.toLowerCase() !== ref.repo.toLowerCase())
      )
        throw new HttpError(503, 'workflow_unavailable');
      return c.json({
        workflow: read
          ? { ...projectRunnerWorkflow(read), request: originalRequest(deps.db, game.id, project, ticket) }
          : null,
        ...(!read && AIUR_OFF),
      });
    }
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
    // The QA game, the only one without a project, answers from its own client with aiur off too, as its detail does.
    if (aiurOff(deps) && project) {
      const ref = scopedRef(project, ticket);
      const runner = workReader(deps);
      if (!runner?.timeline) return c.json({ timeline: [] });
      const read = await runnerRead(() => runner.timeline!(ref), 'ticket_detail_unavailable');
      return c.json({
        timeline: read.flatMap(({ at, kind, label, quote }) =>
          !Number.isFinite(Date.parse(at)) ? [] : [{ at, kind, label: text(label), quote: text(quote) }],
        ),
      });
    }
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
