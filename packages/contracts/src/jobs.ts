import { z } from 'zod';

import { Id, IsoTime, MicroUsd } from './api.js';
import { SceneIdSchema } from './scene.js';

export const JobKind = z.enum(['new_game', 'feature', 'repair', 'scope']);
export const JobState = z.enum([
  'queued',
  'admitted',
  'filed',
  'running',
  'paused_budget',
  'done',
  'failed',
  'cancelled',
]);
export const JobSlot = z.enum(['new_game', 'edit']); // repairs take 'edit'
export const SizeClass = z.enum(['small', 'medium', 'large', 'huge']);
export const Confidence = z.enum(['low', 'medium', 'high']);
/** A thing of the game by where its editor lists it (`map/crypt/gravestone`), or an asset by its catalogue id. */
export const TargetAssetId = z
  .string()
  .max(200)
  .regex(/^(?:t[1-3]:)?[A-Za-z0-9][A-Za-z0-9_-]*(?:\/[a-z0-9][a-z0-9._-]*)+(?:@[A-Za-z0-9_-]+(?:\.\d[\w-]*)*)?$/u);
/** A panel of the editor: its category, and what is open in it. */
export const TargetPanelId = z.string().regex(/^[a-z][a-z0-9_-]{0,63}(?:\/[a-z][a-z0-9_-]{0,63}){0,2}$/u);
export const JobPlan = z.object({
  title: z.string().min(1).max(120),
  summary: z.string().max(4000),
  scope: z.object({ included: z.array(z.string()), excluded: z.array(z.string()) }),
  targetControls: z.array(z.string().min(1)).optional(),
  /*
   * What the creator had attached and open when asking. Ids and nothing else: a task becomes an issue in the game's
   * repository, which can be public, and what its creator typed is private.
   */
  targetAssets: z.array(TargetAssetId).max(50).optional(),
  targetScene: SceneIdSchema.optional(),
  targetPanel: TargetPanelId.optional(),
  tickets: z
    .array(
      z.object({
        key: z.string(),
        skills: z.array(z.string()),
        dependsOn: z.array(z.string()),
        acceptanceCriteria: z.array(z.string()),
      }),
    )
    .min(1)
    .max(12),
});
export const Reservation = z.object({ amountMicroUsd: MicroUsd, sizeClass: SizeClass, confidence: Confidence });
// Members (anyone without admin.budget.set) see the instance's friendly unit, never micro-dollars (core#2323).
// Admins get the admin shape plus these unit fields, so one web reader serves both audiences.
export const Units = z.number().nonnegative();
export const MemberReservation = Reservation.omit({ amountMicroUsd: true });
export const JobStage = z.enum([
  'queued_ogm',
  'waiting_capacity',
  'waiting_provider',
  'building',
  'final_tests',
  'fixing',
  'ready',
  'parked',
  'out_of_budget',
  'paused',
  'done',
  'failed',
  'cancelled',
]); // R27 creator words; OGM-032 maps
export const CreateJobRequest = z.object({
  gameId: Id,
  branchId: z.string().default('main'),
  kind: JobKind,
  complexity: z.number().int().min(1).max(5),
  plan: JobPlan,
  start: z.enum(['now', 'at_reset']).default('now'),
  idempotencyKey: z.string().min(1).max(200).optional(),
});
export const CreateJobAccepted = z.object({
  jobId: Id,
  reused: z.boolean().optional(),
  samePlan: z.boolean().optional(),
  state: z.enum(['queued', 'admitted']),
  reservation: Reservation,
  slot: JobSlot,
  position: z.number().int().nonnegative().optional(),
});
export const AllowanceExceeded = z.object({
  error: z.enum(['allowance_exceeded', 'platform_cap_reached', 'energy_limit_reached']),
  remainingMicroUsd: MicroUsd,
  resetsAt: IsoTime,
  reason: z.literal('weekly_user').optional(),
  offers: z.array(z.enum(['trim', 'split', 'queue', 'ask_admin'])),
  // energy_limit_reached: the instance Energy window the build doesn't fit (#598).
  window: z.enum(['day', 'week', 'month']).optional(),
});
export const MemberCreateJobAccepted = CreateJobAccepted.extend({
  reservation: MemberReservation,
  reservationUnits: Units,
});
export const MemberAllowanceExceeded = AllowanceExceeded.omit({ remainingMicroUsd: true }).extend({
  remainingUnits: Units,
});
export const Job = z.object({
  id: Id,
  gameId: Id,
  branchId: z.string(),
  creatorId: Id,
  kind: JobKind,
  complexity: z.number().int(),
  state: JobState,
  pausedReason: z.enum(['over_reservation', 'budget_exhausted', 'admin']).nullable(),
  start: z.enum(['now', 'at_reset']),
  startAt: IsoTime.nullable(),
  slot: JobSlot,
  plan: JobPlan,
  reservation: Reservation,
  hardCapMicroUsd: MicroUsd,
  usageMicroUsd: MicroUsd,
  aiurRepo: z.string().nullable(),
  aiurIssueNumber: z.number().int().nullable(),
  aiurSpendCapMicroUsd: MicroUsd.nullable(),
  idempotencyKey: z.string().nullable(),
  createdAt: IsoTime,
  updatedAt: IsoTime,
  terminalAt: IsoTime.nullable(),
  failureReasons: z.array(z.string()).optional(),
  stage: JobStage.optional(),
  stageText: z.string().optional(),
  phase: z.enum(['brainstorm', 'plan', 'work', 'review']).optional(),
  progressPercent: z.number().int().min(0).max(100).optional(),
  openRequestCount: z.number().int().nonnegative().optional(),
  position: z.number().int().positive().optional(),
});
export const MemberJob = Job.omit({ hardCapMicroUsd: true, usageMicroUsd: true, aiurSpendCapMicroUsd: true }).extend({
  reservation: MemberReservation,
  reservationUnits: Units,
  usageUnits: Units,
  reservationUsedPercent: z.number().int().nonnegative().nullable().optional(),
});

/** Daemon configuration visible in an authorized job's settings sheet. */
export type JobModelSettings = {
  configuredRoutes:
    | {
        position: number;
        backend: string;
        model: string | null;
        effort: string | null;
      }[]
    | null;
};
// The words OGM-076/079 display verbatim; `paused` reads JOB_WAITING_FOR_ANSWER while aiur holds a decision.
export const JOB_STAGE_WORDS = {
  queued_ogm: 'Waiting for a free slot',
  waiting_capacity: 'Waiting for robot capacity',
  waiting_provider: 'Waiting for robot capacity',
  building: 'Building',
  final_tests: 'Running final tests',
  fixing: 'Fixing a problem',
  ready: 'Ready to try',
  parked: 'Parked',
  out_of_budget: 'Out of budget',
  paused: 'Paused',
  done: 'Done',
  failed: 'Something went wrong',
  cancelled: 'Stopped',
} as const satisfies Record<z.infer<typeof JobStage>, string>;
export const JOB_WAITING_FOR_ANSWER = 'Waiting for your answer';
export const JobTokenClaims = z.object({ jobId: Id, gameId: Id, exp: z.number().int() }); // bearer "gmj1.<b64url json>.<b64url hmac>"

export type JobKind = z.infer<typeof JobKind>;
export type JobState = z.infer<typeof JobState>;
export type JobSlot = z.infer<typeof JobSlot>;
export type SizeClass = z.infer<typeof SizeClass>;
export type Confidence = z.infer<typeof Confidence>;
export type JobPlan = z.infer<typeof JobPlan>;
export type Reservation = z.infer<typeof Reservation>;
export type CreateJobRequest = z.infer<typeof CreateJobRequest>;
export type CreateJobAccepted = z.infer<typeof CreateJobAccepted>;
export type AllowanceExceeded = z.infer<typeof AllowanceExceeded>;
export type Job = z.infer<typeof Job>;
export type MemberReservation = z.infer<typeof MemberReservation>;
export type MemberCreateJobAccepted = z.infer<typeof MemberCreateJobAccepted>;
export type MemberAllowanceExceeded = z.infer<typeof MemberAllowanceExceeded>;
export type MemberJob = z.infer<typeof MemberJob>;
export type JobStage = z.infer<typeof JobStage>;
export type JobTokenClaims = z.infer<typeof JobTokenClaims>;

export const jobsSchemas = {
  'jobs.create-job.request.v1': CreateJobRequest,
  'jobs.create-job.accepted.v1': CreateJobAccepted,
  'jobs.create-job.402.v1': AllowanceExceeded,
  'jobs.job.v1': Job,
  'jobs.member-create-job.accepted.v1': MemberCreateJobAccepted,
  'jobs.member-create-job.402.v1': MemberAllowanceExceeded,
  'jobs.member-job.v1': MemberJob,
  'jobs.token-claims.v1': JobTokenClaims,
} satisfies Record<string, z.ZodType>;
