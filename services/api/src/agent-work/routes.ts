import type { WorkRunner } from '@ogm/contracts';
import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { authorizedCreatorReviewGame, authorizedReviewGame } from '../games/authorize.js';
import type { GameRow } from '../games/games.js';
import { reviewRecipients } from '../games/review-admin.js';
import { getNotifyRuntime } from '../notify/routes.js';
import { insertNotification } from '../notify/store.js';
import { recordReport } from '../worker-progress/reports.js';
import { gameTicketChat } from '../worker-progress/routes.js';
import { trackerRow, workReader, workRef } from '../worker-progress/work-view.js';
import { findRaised, raise, RaiseBody, raisedState, withdrawRaised } from './raised.js';

export const prefix = '/api/v1';

// What an agent that the studio did not start needs to work on a ticket (#4697). Reading a ticket and its chat have
// routes of their own (worker-progress). Every route here asks for the right to edit the game.

const ProgressBody = z
  .object({ percent: z.number().int().min(0).max(100), reason: z.string().trim().min(1).max(200) })
  .strict();
const ticketPath = '/games/:gameId/tickets/:ticket';

async function ownTicket(c: Context<ApiBindings>, game: GameRow) {
  const { ticket, key, repo } = await gameTicketChat(c.get('deps'), game, c.req.param('ticket') ?? '');
  if (!repo) throw new HttpError(404, 'ticket_not_found');
  return { ticket, key, repo, ref: workRef(repo, ticket) };
}

/** Whoever claims: one sign-in, which all agents on a computer share, or a person in the app. */
function holder(c: Context<ApiBindings>): string {
  const { agent, userId } = requirePrincipal(c, ['user']);
  return agent ? `agent:${agent.id}` : `user:${userId}`;
}

/** A daemon starts its own agents and knows no claim, so there is none while it hands out the tickets. */
function claims(deps: AppDeps): Required<Pick<WorkRunner, 'claim' | 'claimedBy' | 'finish'>> {
  const runner = workReader(deps);
  if (!runner?.claim || !runner.claimedBy || !runner.finish) throw new HttpError(503, 'claims_unavailable');
  return runner as WorkRunner & Required<Pick<WorkRunner, 'claim' | 'claimedBy' | 'finish'>>;
}

async function tellOwner(deps: AppDeps, game: GameRow, ticket: string, id: string): Promise<void> {
  for (const userId of reviewRecipients(deps.db, game, deps.config.instanceOwnerId)) {
    const notification = insertNotification(deps.sqlite, {
      userId,
      kind: 'review.ready',
      title: 'Reviews are ready',
      body: 'An agent is waiting for your decision.',
      url: '/all',
      data: { gameId: game.id, ticket, decisionId: id },
    });
    await getNotifyRuntime(deps)
      .deliverStored(notification)
      .catch((error: unknown) => deps.log({ event: 'agent_review_notify_error', error: (error as Error).name }));
  }
}

export default new Hono<ApiBindings>()
  // The skills of a ticket follow from its labels.
  .get(`${ticketPath}/labels`, async (c) => {
    const { ticket, repo } = await ownTicket(c, authorizedReviewGame(c));
    const found = await trackerRow(c.get('deps'), { owner: repo.owner, name: repo.name }, ticket);
    if (!found) throw new HttpError(503, 'ticket_scope_unavailable');
    return c.json({ ticket, title: found.title, labels: found.labels });
  })
  .post(`${ticketPath}/claim`, async (c) => {
    const { ref } = await ownTicket(c, authorizedCreatorReviewGame(c));
    const answer = await claims(c.get('deps')).claim(ref, holder(c));
    if (answer !== 'claimed') throw new HttpError(409, `ticket_${answer}`);
    return c.json({ status: answer });
  })
  .post(`${ticketPath}/progress`, async (c) => {
    const { ref } = await ownTicket(c, authorizedCreatorReviewGame(c));
    const { percent, reason } = await parseBody(c, ProgressBody);
    const deps = c.get('deps');
    if ((await claims(deps).claimedBy(ref)) !== holder(c)) throw new HttpError(409, 'ticket_not_claimed');
    return c.json(recordReport(deps.db, ref, { percent, reason, agent: 'outside' }));
  })
  .post(`${ticketPath}/finish`, async (c) => {
    const game = authorizedCreatorReviewGame(c);
    const { ref, ticket } = await ownTicket(c, game);
    const deps = c.get('deps');
    const answer = await claims(deps).finish(ref, holder(c));
    if (answer !== 'finished') throw new HttpError(409, `ticket_${answer}`);
    withdrawRaised(deps.db, game.id, ticket);
    return c.json({ status: answer });
  })
  .post(`${ticketPath}/reviews`, async (c) => {
    const game = authorizedCreatorReviewGame(c);
    const { ticket, key } = await ownTicket(c, game);
    const body = await parseBody(c, RaiseBody);
    const deps = c.get('deps');
    const creatorId = requirePrincipal(c, ['user']).userId;
    const { id, fresh } = await raise(deps, { gameId: game.id, ticket, key, creatorId, body });
    if (fresh) await tellOwner(deps, game, ticket, id);
    return c.json({ id }, 201);
  })
  .get(`${ticketPath}/reviews/:reviewId`, async (c) => {
    const game = authorizedReviewGame(c);
    const { ticket } = await ownTicket(c, game);
    const { db } = c.get('deps');
    const raised = findRaised(db, game.id, c.req.param('reviewId'));
    if (raised?.ticket !== ticket) throw new HttpError(404, 'review_not_found');
    return c.json(raisedState(db, game.id, raised));
  });
