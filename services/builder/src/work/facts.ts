import type { WorkFacts } from '@ogm/contracts';

// The fleet tick (the launcher) owns every `agent:*` state after these; the API only writes todo, queued, cancelled.
const LIVE = new Set(['in-progress', 'rework', 'ci-wait', 'human-review', 'merging']);

export type IssueView = {
  state: 'open' | 'closed';
  stateReason: string | null;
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
export function workFacts(issue: IssueView, pr?: { number: number; merged: boolean }): WorkFacts {
  const states = agentStates(issue.labels);
  const held =
    issue.labels.some((label) => label.toLowerCase().startsWith('hold:')) ||
    states.some((state) => state.startsWith('paused'));
  const blocked = issue.openBlockers > 0 || states.includes('blocked');
  const facts: WorkFacts = {
    state: issue.state === 'closed' ? 'closed' : states.some((state) => LIVE.has(state)) ? 'in_progress' : 'open',
    held,
    blocked,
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
