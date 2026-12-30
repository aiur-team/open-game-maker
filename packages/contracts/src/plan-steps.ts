/**
 * How many steps one plan can hold. Contracts, API, `gm` and the hand-in page (`gm-new-game/references/hand-in.md`)
 * all use this number. Filing writes one issue for each step and one link for each wait, and GitHub slows an account down
 * after some hundreds of writes in an hour; a filing that it stops goes on later from where it was.
 */
export const MAX_PLAN_STEPS = 200;

/** How many steps one job may put in the studio's own queue. A longer plan never queues more work than this at once. */
export const MAX_STUDIO_STEPS = 12;

/** How many steps or tickets one step can wait for. */
export const MAX_STEP_WAITS = 12;

export const TOO_MANY_STEPS = `A plan can have at most ${MAX_PLAN_STEPS} steps. Join small steps, or hand in the rest later.`;
export const TOO_MANY_WAITS = `A step can wait for at most ${MAX_STEP_WAITS} others. Let it wait for the last ones only.`;

/** A ticket outside the plan: `#12` in the game's own repository, or `owner/name#12` in the named one. */
export type TicketReference = { repo?: string; number: number };

const REFERENCE = /^(?:([a-z\d](?:-?[a-z\d]){0,38}\/(?!\.{1,2}#)[\w.-]{1,100}))?#([1-9]\d{0,9})$/iu;

/** The ticket that a step's `dependsOn` entry names, or null for an entry that can only be the key of a step. */
export function ticketReference(need: string): TicketReference | null {
  const match = REFERENCE.exec(need);
  if (!match) return null;
  return { ...(match[1] ? { repo: match[1] } : {}), number: Number(match[2]) };
}

/** What a reader is told instead of a ticket in another repository, which they may not be allowed to see. */
export const OUTSIDE = 'outside';

/** A plan as a browser may have it: a wait for a ticket in another repository says `outside`, once, and no more. */
export function withoutOutsideNames<Plan extends { tickets: { dependsOn: string[] }[] }>(plan: Plan): Plan {
  const isOutside = (need: string) => ticketReference(need)?.repo !== undefined;
  return {
    ...plan,
    tickets: plan.tickets.map((step) =>
      step.dependsOn.some(isOutside)
        ? { ...step, dependsOn: [...step.dependsOn.filter((need) => !isOutside(need)), OUTSIDE] }
        : step,
    ),
  };
}
