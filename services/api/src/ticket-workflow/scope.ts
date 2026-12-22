import type { Context } from 'hono';
import type { ApiBindings } from '../app/types.js';
import { HttpError } from '../app/errors.js';
import { authorizedActivityGame, authorizedReviewGame } from '../games/authorize.js';
import type { GameRow } from '../games/games.js';
import { isQaGame } from '../qa/state.js';
import { ownsTicket } from '../worker-progress/detail.js';
import { ticketScope } from '../worker-progress/scope.js';

export async function scopedTicket(c: Context<ApiBindings>, authorize?: (c: Context<ApiBindings>) => GameRow) {
  const game = authorize
    ? authorize(c)
    : c.req.query('activity') === '1'
      ? authorizedActivityGame(c)
      : authorizedReviewGame(c);
  const deps = c.get('deps');
  const ticket = c.req.param('ticket') ?? '';
  if (!/^[\w-]{1,64}$/u.test(ticket)) throw new HttpError(404, 'ticket_not_found');
  if (isQaGame(deps.db, game.id)) return { game, deps, ticket, project: null };
  const repo = game.githubOwner && game.githubRepo ? { owner: game.githubOwner, name: game.githubRepo } : undefined;
  if (!repo || !game.slug || !deps.registry.trackerTickets) throw new HttpError(503, 'ticket_scope_unavailable');
  const project = `${repo.owner}/${repo.name}`;
  const scope = ticketScope(deps.db, game.id, game.slug, project);
  const owned = await ownsTicket(deps, repo, scope, ticket).catch(() => {
    throw new HttpError(503, 'ticket_scope_unavailable');
  });
  if (!owned) throw new HttpError(404, 'ticket_not_found');
  return { game, deps, ticket, project };
}

export const matchesTicket = (url: string | null | undefined, project: string, ticket: string) =>
  url?.toLowerCase() === `https://github.com/${project}/issues/${ticket}`.toLowerCase();
