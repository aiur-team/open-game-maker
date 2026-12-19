import { describe, expect, it } from 'vitest';

import { workFacts, type IssueView } from '../../src/work/facts.js';

const open = (labels: string[], openBlockers = 0): IssueView => ({
  state: 'open',
  stateReason: null,
  labels,
  updatedAt: '2026-12-18T00:00:00Z',
  openBlockers,
});

// The board shows three states (Queued, Building, Done); a wrong mapping shows a creator stale or false progress.
describe('label to V1 wire state', () => {
  it.each([
    [['agent:todo', 'agent:queued'], 'open'],
    [[], 'open'],
    [['agent:in-progress'], 'in_progress'],
    [['agent:rework'], 'in_progress'],
    [['agent:ci-wait'], 'in_progress'],
    [['agent:human-review'], 'in_progress'],
    [['Agent:Merging'], 'in_progress'],
  ])('%j reads %s', (labels, state) => {
    expect(workFacts(open(labels)).state).toBe(state);
  });

  it('derives held and blocked as badges without changing the state', () => {
    expect(workFacts(open(['agent:todo', 'hold:after-monday']))).toMatchObject({
      state: 'open',
      held: true,
      reasons: ['hold:after-monday'],
    });
    expect(workFacts(open(['agent:in-progress', 'agent:paused-decision']))).toMatchObject({
      state: 'in_progress',
      held: true,
    });
    expect(workFacts(open(['agent:todo'], 1))).toMatchObject({
      state: 'open',
      blocked: true,
      held: false,
      reasons: ['blocked-by:1'],
    });
  });

  it('reads a closed ticket as delivered only when merged or completed, never when cancelled', () => {
    const closed = (stateReason: string | null, labels: string[] = []): IssueView => ({
      ...open(labels),
      state: 'closed',
      stateReason,
    });
    expect(workFacts(closed(null), { number: 3, merged: true }).outcome).toBe('delivered');
    expect(workFacts(closed('completed')).outcome).toBe('delivered');
    expect(workFacts(closed('not_planned'), { number: 3, merged: false }).outcome).toBe('cancelled');
    expect(workFacts(closed('completed', ['agent:cancelled'])).outcome).toBe('cancelled');
    expect(workFacts(closed(null), { number: 3, merged: false }).outcome).toBe('failed');
    expect(workFacts(open(['agent:in-progress'])).outcome).toBeUndefined();
  });
});
