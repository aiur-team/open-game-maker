import { z } from 'zod';

import { GameId, Id, IsoTime } from './api.js';

/** A report frame stays below the bridge message limit, including its envelope. */
export const REPORT_CAPTURE_MAX_CHARS = 3_145_728;
export const REPORT_CAPTURE_MAX_DIMENSION = 3072;
/** The moments a game keeps for a bug report, newest first: now, then 5, 10 and 15 s earlier. */
export const REPORT_STILL_OFFSETS_MS = [0, 5_000, 10_000, 15_000] as const;
/** Starts the part of a bug request's scope that holds its log: folded in the ticket, a file in the chat (#4106). */
export const REPORT_LOG_PREFIX = 'Log:\n';
export type ReportStillOffset = (typeof REPORT_STILL_OFFSETS_MS)[number];

export const ReportFrame = z.object({
  file: z.string().max(300),
  line: z.number().int(),
  col: z.number().int().optional(),
  fn: z.string().max(120).optional(),
});
export const ReportError = z.object({
  type: z.string().max(80),
  message: z.string().max(1000),
  frames: z.array(ReportFrame).max(50),
});
const reportFields = z.object({
  gameId: GameId,
  liveTicket: z
    .string()
    .regex(/^[1-9]\d{0,15}$/u)
    .optional(),
  releaseId: Id.optional(),
  buildHash: z.string().regex(/^[A-Za-z0-9:_-]{1,200}$/),
  text: z.string().max(2000).optional(),
  error: ReportError.optional(),
  screenshot: z
    .string()
    .max(32768)
    .regex(/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/u)
    .optional(),
  captures: z
    .array(
      z.object({
        label: z.string().min(1).max(32),
        fallback: z.boolean().optional(),
        image: z
          .string()
          .max(REPORT_CAPTURE_MAX_CHARS)
          .regex(/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/u),
      }),
    )
    .max(REPORT_STILL_OFFSETS_MS.length)
    .optional(),
  bundleKey: z.string().max(200).optional(),
});
export const CreateReport = z.union([
  reportFields.extend({ requestKey: z.never().optional(), skipRepair: z.boolean().optional() }),
  reportFields.extend({ requestKey: z.string().regex(/^[A-Za-z0-9:_-]{1,100}$/), skipRepair: z.literal(true) }),
]);
export const ReportRoute = z.enum(['game_repair', 'platform', 'editor_hint', 'stored']);
export const CreateReportResponse = z.object({
  reportId: Id,
  capturesStored: z.number().int().min(0).max(REPORT_STILL_OFFSETS_MS.length).optional(),
  signature: z.string().length(64),
  route: ReportRoute,
  // Production keeps the report and has no agents, so the app must not ask it for a repair job (#3723).
  storedOnly: z.literal(true).optional(),
  jobId: Id.optional(),
  pendingBudget: z.literal(true).optional(),
  budgetReason: z.literal('weekly_user').optional(),
  resetsAt: IsoTime.optional(),
});
export interface IssueWriter {
  file(input: {
    title: string;
    body: string;
    labels: string[];
    gameId?: string;
    idempotencyKey?: string;
    reconcile?: boolean;
  }): Promise<{ ref: string }>;
} // never carries agent:todo

export const ReplayClass = z.enum(['reproduces_with_error', 'reproduces_no_error', 'not_reproducible']);
export const ReplayReason = z.enum(['no_actions', 'no_keyframe', 'state_mismatch', 'timeout']);
export const ReplayResult = z.strictObject({
  class: ReplayClass,
  reason: ReplayReason.optional(),
  errorsSeen: z.array(z.string().max(16_384)).max(1_000),
  finalState: z.unknown(),
  finalProbes: z.record(z.string().max(128), z.union([z.number(), z.string(), z.boolean()])),
  scriptPath: z.string().min(1).max(500),
  durationMs: z.number().int().nonnegative(),
});
export const ReplaySummary = z.strictObject({
  class: ReplayClass,
  reason: ReplayReason.optional(),
  durationMs: z.number().int().nonnegative(),
});
export const RepairTicket = z.strictObject({
  title: z.string().min(1).max(120),
  body: z.string().min(1).max(16_000),
  labels: z.array(z.string().min(1).max(100)).max(20),
});
export const EditorHint = z.strictObject({
  controlId: z.string().min(1).max(120),
  suggestion: z.enum(['increase', 'decrease', 'toggle']),
  reason: z.string().min(1).max(240),
});
export const PromiseRef = z.strictObject({
  specPath: z.string().regex(/^promises\/[0-9a-f]{64}\.spec\.ts$/),
  replayPath: z.string().regex(/^promises\/[0-9a-f]{64}\.replay\.json$/),
});
export const PromiseArtifact = z.strictObject({
  ...PromiseRef.shape,
  spec: z.string().min(1).max(8_000),
  replay: z.string().min(1).max(100_000),
});
export const TriageResult = z
  .strictObject({
    reportId: Id,
    replay: ReplaySummary,
    signature: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    diagnosticsKey: z.string().min(1).max(200).optional(),
    ticket: RepairTicket.optional(),
    promise: PromiseRef.optional(),
    editorHint: EditorHint.optional(),
    dedupedInto: Id.optional(),
  })
  .superRefine((value, context) => {
    const error = value.replay.class === 'reproduces_with_error';
    if (!error && (value.ticket || value.promise || value.signature)) {
      context.addIssue({ code: 'custom', message: 'only reproduced errors may carry repair work' });
    }
    if ((value.ticket || value.promise) && (!error || !value.signature)) {
      context.addIssue({ code: 'custom', message: 'repair work requires a reproduced-error signature' });
    }
    if (value.editorHint && (value.ticket || value.promise)) {
      context.addIssue({ code: 'custom', message: 'editor hints cannot carry repair work' });
    }
  });
export const TriageClaim = z
  .strictObject({
    reportId: Id,
    gameId: GameId,
    releaseId: Id.optional(),
    buildHash: z.string().regex(/^[A-Za-z0-9:_-]{1,200}$/),
    route: z.enum(['game_repair', 'editor_hint']),
    jobId: Id.optional(),
    text: z.string().max(2000).optional(),
    error: ReportError.optional(),
    // Old API versions included a signed URL; consumers discard it and fetch by report ID.
    bundleUrl: z.string().url().optional(),
  })
  .transform(({ bundleUrl: legacy, ...claim }) => {
    void legacy;
    return claim;
  });
export const CompleteTriage = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('triaged'), result: TriageResult }),
  z.strictObject({
    status: z.literal('stored'),
    reason: z.enum(['bundle_fetch_failed', 'bundle_too_large', 'invalid_bundle', 'replay_failed']),
  }),
]);

export type ReportFrame = z.infer<typeof ReportFrame>;
export type ReportError = z.infer<typeof ReportError>;
export type CreateReport = z.infer<typeof CreateReport>;
export type ReportRoute = z.infer<typeof ReportRoute>;
export type CreateReportResponse = z.infer<typeof CreateReportResponse>;
export type ReplayClass = z.infer<typeof ReplayClass>;
export type ReplayReason = z.infer<typeof ReplayReason>;
export type ReplayResult = z.infer<typeof ReplayResult>;
export type ReplaySummary = z.infer<typeof ReplaySummary>;
export type RepairTicket = z.infer<typeof RepairTicket>;
export type EditorHint = z.infer<typeof EditorHint>;
export type PromiseRef = z.infer<typeof PromiseRef>;
export type PromiseArtifact = z.infer<typeof PromiseArtifact>;
export type TriageResult = z.infer<typeof TriageResult>;
export type TriageClaim = z.infer<typeof TriageClaim>;
export type CompleteTriage = z.infer<typeof CompleteTriage>;

export const reportsSchemas = {
  'reports.create.request.v1': CreateReport,
  'reports.create.response.v1': CreateReportResponse,
  'reports.triage.result.v1': TriageResult,
  'reports.triage.complete.v1': CompleteTriage,
} satisfies Record<string, z.ZodType>;
