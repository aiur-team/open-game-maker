import { z } from 'zod';

// aiur's ticket detail (aiur-team/aiur#8043, `GET /api/v1/tickets/:identifier/detail`): what a ticket did, for open and
// closed tickets alike. Only the fields a host shows are required; everything else aiur adds passes through.

const PrSchema = z
  .object({
    number: z.number().int(),
    url: z.string(),
    state: z.string(),
    draft: z.boolean().optional(),
    merged_at: z.string().nullish(),
    ci: z.object({ state: z.string() }).loose().nullish(),
  })
  .loose();

export const TicketDetailMediaSchema = z
  .object({
    id: z.string(),
    kind: z.string(),
    mime: z.string().nullish(),
    round: z.number().int().nullish(),
    caption: z.string().nullish(),
    url: z.string(),
  })
  .loose();

const TimelineEntrySchema = z
  .object({
    at: z.string().nullable(),
    kind: z.string(),
    round: z.number().int().nullish(),
    label: z.string().nullish(),
    detail: z.record(z.string(), z.unknown()).nullish(),
  })
  .loose();

export const TicketDetailSchema = z
  .object({
    identifier: z.string(),
    title: z.string(),
    url: z.string().nullish(),
    version: z.string().optional(),
    state: z.string(),
    status: z.string(),
    phase: z.string().nullish(),
    summary: z.object({ text: z.string() }).loose().nullish(),
    pr: PrSchema.nullish(),
    media: z.array(TicketDetailMediaSchema).default([]),
    timeline: z.array(TimelineEntrySchema).default([]),
    // Aiur's cursor encodes the full timeline entry. Keep it on the server.
    next_cursor: z.string().nullish(),
    live: z.object({ running: z.boolean(), activity: z.string().nullish() }).loose().nullish(),
  })
  .loose();

export type TicketDetail = z.output<typeof TicketDetailSchema>;
export type TicketDetailMedia = z.output<typeof TicketDetailMediaSchema>;
export type TicketDetailQuery = { timelineLimit?: number; cursor?: string; project?: string };

export function ticketDetailPath(id: string, query: TicketDetailQuery = {}): string {
  const params = new URLSearchParams();
  if (query.timelineLimit !== undefined) params.set('timeline_limit', String(query.timelineLimit));
  if (query.cursor !== undefined) params.set('cursor', query.cursor);
  if (query.project !== undefined) params.set('project', query.project);
  const suffix = params.size === 0 ? '' : `?${params.toString()}`;
  return `/api/v1/tickets/${encodeURIComponent(id)}/detail${suffix}`;
}
