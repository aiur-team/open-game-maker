import type { WorkflowInstance } from '@ogm/aiur-client';
import type { WorkWorkflow } from '@ogm/contracts';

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

// Keep the public shape the same for either source, and expose only a gate's associated review.
export function projectRunnerWorkflow(read: WorkWorkflow) {
  return {
    title: read.title,
    interpretation: read.interpretation,
    stages: read.stages.map(({ id, lane, needs, kind, status, round, review }) => ({
      id,
      lane,
      needs,
      kind,
      status,
      round,
      ...(kind === 'gate' && review ? { review: { id: review.id, verdict: review.verdict } } : {}),
    })),
    ...(typeof read.etaSeconds === 'number' && Number.isFinite(read.etaSeconds) && read.etaSeconds >= 0
      ? { etaSeconds: read.etaSeconds }
      : {}),
  };
}
