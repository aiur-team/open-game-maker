import { MAX_STUDIO_STEPS, ticketReference, type JobKind, type JobPlan } from '@ogm/contracts';

import { HttpError } from '../app/errors.js';

/**
 * The studio puts every step of an edit into its own queue in one go, so such a plan stays as short as it always was,
 * however long a new game's plan may be: that one is filed for its own agent, or planned again as one job per step.
 * Its workers are held back by GitHub links between the plan's own tickets only, so a step that waits for anything else
 * would start too early.
 */
export function requireStudioPlan(kind: JobKind, plan: JobPlan): void {
  if (kind === 'new_game') return;
  if (plan.tickets.length > MAX_STUDIO_STEPS)
    throw new HttpError(
      400,
      'plan_refused',
      `The studio builds at most ${MAX_STUDIO_STEPS} steps of one request. Split it into several requests.`,
    );
  const waits = plan.tickets.find(({ dependsOn }) => dependsOn.some(ticketReference));
  if (waits)
    throw new HttpError(
      400,
      'plan_refused',
      `Step "${waits.key}" waits for a ticket outside this request, which the studio cannot do yet.`,
    );
}
