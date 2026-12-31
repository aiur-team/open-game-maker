import { ticketReference, type JobPlan } from '@ogm/contracts';

import { PARENT_TICKET_KEY } from './parent.js';
import { PLANNER_TICKET_KEY } from './planner-issue.js';
import { validateStructuredFields } from './render.js';

/**
 * The plan's tickets with every dependency before the ticket that needs it; throws on a plan that has no such order. With
 * `outside`, a step may also wait for a ticket outside the plan (`#12`, `owner/name#12`), which has no place in the order.
 * The studio's own queue cannot hold a step for one, so only plans that others build pass it.
 */
export function dependencyOrder(
  tickets: JobPlan['tickets'],
  { outside = false }: { outside?: boolean } = {},
): JobPlan['tickets'] {
  const byKey = new Map(tickets.map((ticket) => [ticket.key, ticket]));
  if (byKey.size !== tickets.length) throw new Error('plan ticket keys must be unique');
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const ordered: JobPlan['tickets'] = [];

  function visit(key: string): void {
    if (visited.has(key)) return;
    if (visiting.has(key)) throw new Error(`plan ticket dependency cycle at ${key}`);
    const ticket = byKey.get(key);
    if (!ticket)
      throw new Error(`unknown plan ticket dependency ${key}: it is no step of this plan, and no ticket like #12`);
    visiting.add(key);
    for (const dependency of ticket.dependsOn) if (!outside || !ticketReference(dependency)) visit(dependency);
    visiting.delete(key);
    visited.add(key);
    ordered.push(ticket);
  }

  for (const ticket of tickets) visit(ticket.key);
  return ordered;
}

/** Why a plan from outside could not be filed as tickets, in words for its agent; null for a plan that can. */
export function planProblem(plan: JobPlan): string | null {
  for (const { key } of plan.tickets) {
    // The key goes into the marker that finds the ticket again on GitHub.
    if (!/^[A-Za-z0-9_-]{1,60}$/.test(key)) return `ticket key "${key}" may hold only letters, digits, - and _`;
    if (key === PARENT_TICKET_KEY || key === PLANNER_TICKET_KEY) return `ticket key "${key}" is reserved`;
  }
  try {
    for (const ticket of dependencyOrder(plan.tickets, { outside: true })) validateStructuredFields(plan, ticket);
  } catch (error) {
    return (error as Error).message;
  }
  return null;
}
