import { z } from 'zod';

import { MAX_PLAN_STEPS, TOO_MANY_STEPS } from './plan-steps.js';
import { AgreedScope, AgreedScopeTicket } from './scope.js';

const WORDS = ['title', 'skills', 'acceptanceCriteria'] as const;

/** A step of a plan for a game that exists. One with an `issue` has its ticket already, and that says what it is. */
export const GamePlanStep = AgreedScopeTicket.partial({ title: true, skills: true, acceptanceCriteria: true })
  .extend({ issue: z.number().int().positive().optional() })
  .superRefine((step, ctx) => {
    for (const word of WORDS) {
      if (step.issue === undefined && step[word] === undefined)
        ctx.addIssue({
          code: 'custom',
          path: [word],
          message: `step "${step.key}" has no ticket yet, so it needs this`,
        });
      if (step.issue !== undefined && step[word] !== undefined)
        ctx.addIssue({ code: 'custom', path: [word], message: `#${step.issue} says this already; leave it out` });
    }
  });

/** A plan for more work on a game that exists (#5036), handed in by its owner or the owner's agent. */
export const GamePlan = AgreedScope.pick({ title: true, summary: true, scope: true, complexity: true })
  .extend({ tickets: z.array(GamePlanStep).min(1).max(MAX_PLAN_STEPS, TOO_MANY_STEPS) })
  .strict();
export type GamePlan = z.infer<typeof GamePlan>;

/** What the app holds of it. A step without `issue` is not filed yet. */
export const HeldGamePlan = z.object({
  planId: z.string(),
  /** False when this very plan was handed in before. */
  created: z.boolean(),
  steps: z.array(z.object({ key: z.string(), issue: z.number().int().positive().optional() })),
});
export type HeldGamePlan = z.infer<typeof HeldGamePlan>;
