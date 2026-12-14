import { z } from 'zod';

import { Id, IsoTime, MicroUsd } from './api.js';
import { Confidence, CreateJobRequest, SizeClass, Units } from './jobs.js';

const SizeClassKind = z.enum(['new_game', 'feature', 'repair']);

export const BudgetStatus = z.object({
  remainingMicroUsd: MicroUsd,
  remainingPercent: z.number().min(0).max(100),
  unitLabel: z.string(),
  resetsAt: IsoTime,
  freeSlots: z.object({ new_game: z.number().int(), edit: z.number().int() }),
  queued: z.array(Id),
  dailyLimitActive: z.boolean().optional(),
  weeklyJobs: z
    .object({
      newGames: z.number().int().nonnegative().nullable(),
      edits: z.number().int().nonnegative().nullable(),
      resetsAt: IsoTime,
    })
    .optional(),
});
// Members see units only (core#2323); admins get BudgetStatus plus these unit fields.
export const MemberBudgetStatus = BudgetStatus.omit({ remainingMicroUsd: true }).extend({
  units: Units,
  label: z.string(),
});
export const EstimateRequest = z.object({
  gameId: Id,
  summary: z.string().min(1).max(2000),
  complexity: CreateJobRequest.shape.complexity.optional(),
});
export const Estimate = z.object({
  sizeClass: SizeClass,
  rangeMicroUsd: z.tuple([MicroUsd, MicroUsd]),
  confidence: Confidence,
  fits: z.boolean(),
  allowance: z
    .object({
      rangePercent: z.tuple([z.number().nonnegative(), z.number().nonnegative()]).nullable(),
      remainingPercent: z.number().min(0).max(100),
      overBalance: z.boolean(),
    })
    .optional(),
});
export const MemberEstimate = Estimate.omit({ rangeMicroUsd: true }).extend({ rangeUnits: z.tuple([Units, Units]) });
export const SizeClassRow = z.object({
  kind: SizeClassKind,
  sizeClass: SizeClass,
  p50MicroUsd: MicroUsd,
  p80MicroUsd: MicroUsd,
  samples: z.number().int(),
});
export const BudgetSettings = z.object({
  resetZone: z.string(),
  unitLabel: z.string(),
  microUsdPerUnit: MicroUsd.positive(),
  platformCapMicroUsd: MicroUsd,
  slots: z.object({ new_game: z.number().int().min(0), edit: z.number().int().min(0) }),
  hardCapMultiplier: z.number().positive(),
});
export const Allowance = z.object({
  userId: Id,
  dailyMicroUsd: MicroUsd,
  remainingMicroUsd: MicroUsd,
  resetsAt: IsoTime,
});

export type BudgetStatus = z.infer<typeof BudgetStatus>;
export type MemberBudgetStatus = z.infer<typeof MemberBudgetStatus>;
export type EstimateRequest = z.infer<typeof EstimateRequest>;
export type Estimate = z.infer<typeof Estimate>;
export type MemberEstimate = z.infer<typeof MemberEstimate>;
export type SizeClassRow = z.infer<typeof SizeClassRow>;
export type BudgetSettings = z.infer<typeof BudgetSettings>;
export type Allowance = z.infer<typeof Allowance>;

export const budgetSchemas = {
  'budget.status.v1': BudgetStatus,
  'budget.estimate.request.v1': EstimateRequest,
  'budget.estimate.v1': Estimate,
  'budget.member-status.v1': MemberBudgetStatus,
  'budget.member-estimate.v1': MemberEstimate,
  'budget.size-class-row.v1': SizeClassRow,
  'budget.settings.v1': BudgetSettings,
  'budget.allowance.v1': Allowance,
} satisfies Record<string, z.ZodType>;
