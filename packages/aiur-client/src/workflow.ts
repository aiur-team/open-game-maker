import { z } from 'zod';

import { AiurHttpError } from './errors.js';

// Project only the fields the creator can use; attempts also contain worker output and internal context.
const WorkflowSchema = z.object({
  ticket: z.object({ identifier: z.string(), title: z.string(), url: z.string().nullish() }),
  definition: z.object({
    id: z.string(),
    stages: z.array(
      z.object({
        id: z.string(),
        lane: z.string(),
        needs: z.array(z.string()),
        gate: z.object({ authority: z.enum(['human_required', 'supervisor_allowed']).optional() }).optional(),
      }),
    ),
  }),
  current: z.record(z.string(), z.string()),
  attempts: z.array(
    z.object({
      id: z.string(),
      stage: z.string(),
      lane: z.string(),
      status: z.enum(['ready', 'running', 'waiting', 'completed', 'returned', 'superseded']),
      round: z.number().int().positive(),
    }),
  ),
  skipped: z.array(z.string()).default([]),
  reviewers: z.record(z.string(), z.enum(['requester', 'agent'])).default({}),
  interpretation: z.string().nullish(),
});

export type WorkflowInstance = z.output<typeof WorkflowSchema>;
export interface AiurWorkflowClient {
  workflow(ticket: string, project: string, signal?: AbortSignal): Promise<WorkflowInstance | null>;
}

type FetchResponse = (method: string, path: string, request?: { signal?: AbortSignal }) => Promise<{ body: unknown }>;

export function workflowViews(fetchResponse: FetchResponse): AiurWorkflowClient {
  return {
    async workflow(ticket, project, signal) {
      try {
        const query = new URLSearchParams({ project });
        const { body } = await fetchResponse(
          'GET',
          `/api/v1/workflows/instances/${encodeURIComponent(ticket)}?${query}`,
          {
            signal,
          },
        );
        return z.object({ data: WorkflowSchema }).parse(body).data;
      } catch (error) {
        if (error instanceof AiurHttpError && error.status === 404 && error.code === 'workflow_not_found') return null;
        throw error;
      }
    },
  };
}
