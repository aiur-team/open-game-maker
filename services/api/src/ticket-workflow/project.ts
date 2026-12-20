import type { WorkflowInstance } from '@ogm/aiur-client';

// Only current attempts count: a return can invalidate a previously completed stage.
export function projectWorkflow(read: WorkflowInstance) {
  const attempts = new Map(read.attempts.map((attempt) => [attempt.id, attempt]));
  return {
    title: read.ticket.title,
    interpretation: read.interpretation ?? null,
    stages: read.definition.stages.map((stage) => {
      const attempt = attempts.get(read.current[stage.id] ?? '');
      const current = attempt?.stage === stage.id ? attempt : undefined;
      return {
        id: stage.id,
        lane: stage.lane,
        needs: stage.needs,
        kind: stage.gate ? ('gate' as const) : ('work' as const),
        status: read.skipped.includes(stage.id) ? ('skipped' as const) : (current?.status ?? 'pending'),
        round: current?.round ?? null,
      };
    }),
  };
}
