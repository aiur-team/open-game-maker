import type { WorkFacts } from '@ogm/contracts';

// The fleet tick (the launcher) owns every `agent:*` state after these; the API only writes todo, queued, cancelled.
const LIVE = new Set(['in-progress', 'rework', 'ci-wait', 'human-review', 'merging']);

export type IssueView = {
  state: 'open' | 'closed';
  stateReason: string | null;
  closedAt?: string;
  title?: string;
  labels: string[];
  updatedAt: string;
  openBlockers: number;
};

function agentStates(labels: string[]): string[] {
  return labels
    .map((label) => label.trim().toLowerCase())
    .filter((label) => label.startsWith('agent:'))
    .map((label) => label.slice('agent:'.length));
}

/** Map one issue and its linked PR to V1's wire states: todo/queued are Open, a worker's states are Active. */
export function workFacts(issue: IssueView, pr?: WorkFacts['pr']): WorkFacts {
  const states = agentStates(issue.labels);
  const holds = issue.labels.filter((label) => {
    const lower = label.toLowerCase();
    return lower.startsWith('hold:') || lower.startsWith('agent:paused');
  });
  const blocks = [
    ...(issue.openBlockers > 0 ? [`blocked-by:${issue.openBlockers}`] : []),
    ...issue.labels.filter((label) => label.toLowerCase() === 'agent:blocked'),
  ];
  const facts: WorkFacts = {
    state: issue.state === 'closed' ? 'closed' : states.some((state) => LIVE.has(state)) ? 'in_progress' : 'open',
    held: holds.length > 0,
    blocked: blocks.length > 0,
    reasons: [...holds, ...blocks],
    ...(issue.title ? { title: issue.title } : {}),
    updatedAt: issue.updatedAt,
    ...(pr ? { pr } : {}),
  };
  if (facts.state === 'closed') facts.outcome = outcome(issue, states, pr);
  return facts;
}

function outcome(issue: IssueView, states: string[], pr?: { merged: boolean }): WorkFacts['outcome'] {
  if (issue.stateReason === 'not_planned' || issue.stateReason === 'duplicate' || states.includes('cancelled'))
    return 'cancelled';
  if (states.includes('error')) return 'failed';
  if (pr?.merged || issue.stateReason === 'completed') return 'delivered';
  return 'failed';
}
