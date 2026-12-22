import type { Context } from 'hono';

import {
  AgentDefault,
  agentDefaultLabels,
  agentFromLabels,
  effortFromLabels,
  type TicketAgentView,
} from '@ogm/contracts';

import { actorFromPrincipal } from '../accounts/actor.js';
import { AIUR_OFF, refuseAiurOff } from '../app/aiur-switch.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { agentOptions, offered, readAgentDefault } from '../energy/agent-defaults.js';
import { agentRoutesOff } from '../energy/agent-routes.js';
import { authorizedCreatorReviewGame, isCurrentGameEditor } from '../games/authorize.js';
import { scopedTicket } from './scope.js';

// One ticket's model, class and effort in its chat's Ticket tab (#2158). The ticket's `model:` labels are the record:
// whatever dispatches the ticket next reads them, and the builder files the creator's Settings default the same way.

const numbered = (ticket: string) => /^[1-9]\d{0,15}$/u.test(ticket);

async function labelsOf(c: Context<ApiBindings>, project: string, ticket: string) {
  const read = c.get('deps').registry.reviewLabels;
  if (!read || !numbered(ticket)) throw new HttpError(503, 'ticket_labels_unavailable');
  return read(project, ticket).catch(() => {
    throw new HttpError(503, 'ticket_labels_unavailable');
  });
}

export async function readTicketModel(c: Context<ApiBindings>): Promise<TicketAgentView> {
  const { game, deps, ticket, project } = await scopedTicket(c);
  const principal = requirePrincipal(c, ['user']);
  const fallback = readAgentDefault(deps.db, actorFromPrincipal(principal).userId);
  const base = { value: null, effort: null, default: fallback, options: null, editable: false };
  c.header('Cache-Control', 'private, no-store');
  if (agentRoutesOff(deps)) return { ...base, ...AIUR_OFF };
  // A QA game's tickets are not GitHub issues, so there are no labels to read or set.
  if (!project) return base;
  const [options, labels] = await Promise.all([agentOptions(deps), labelsOf(c, project, ticket)]);
  const value = options ? agentFromLabels(labels, options) : null;
  return {
    ...base,
    value,
    effort: value ? null : effortFromLabels(labels),
    options,
    editable: isCurrentGameEditor(deps, game, principal),
  };
}

// Only the game's current editors change what its ticket runs on.
export async function writeTicketModel(c: Context<ApiBindings>): Promise<TicketAgentView> {
  const { deps, ticket, project } = await scopedTicket(c, authorizedCreatorReviewGame);
  const value = await parseBody(c, AgentDefault);
  if (agentRoutesOff(deps)) refuseAiurOff(deps);
  const write = deps.registry.ticketModelWriter;
  if (!project || !write || !numbered(ticket)) throw new HttpError(503, 'ticket_labels_unavailable');
  const options = await agentOptions(deps);
  if (options === null) throw new HttpError(503, 'model_routes_unavailable');
  if (!offered(options, value)) throw new HttpError(422, 'model_not_offered');
  const labels = agentDefaultLabels(value);
  await write(project, ticket, [labels.model, ...(labels.effort ? [labels.effort] : [])]).catch(() => {
    throw new HttpError(503, 'ticket_labels_unavailable');
  });
  const actor = actorFromPrincipal(requirePrincipal(c, ['user']));
  return { value, effort: null, default: readAgentDefault(deps.db, actor.userId), options, editable: true };
}
