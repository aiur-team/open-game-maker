import { EXTERNAL_WORKER_LABEL, type WorkRef, type WorkRunner } from '@ogm/contracts';

import type { GitHubRequest, IssuesClient } from '../github/issues.js';
import { withJobDispatchLock } from '../intake/job-lock.js';
import type { WorkEventLog } from './events.js';
import type { IssueView } from './facts.js';
import { split } from './github-reads.js';

const CLAIMED = 'agent:in-progress';
const WAITING = ['agent:todo', 'agent:queued'];
const HELD = /^(?:hold$|hold:|agent:paused|agent:blocked$)/u;

type Deps = {
  issues: Pick<IssuesClient, 'ensureLabel' | 'addLabels' | 'removeLabel'>;
  request: GitHubRequest;
  events: WorkEventLog;
  view(ref: WorkRef): Promise<IssueView>;
};

/**
 * How an agent that no launcher started takes a ticket and hands it in (#4697). GitHub shows only that somebody from
 * outside has it; who that is stays in the event log.
 */
export function createOutsideClaims(deps: Deps): Required<Pick<WorkRunner, 'claim' | 'claimedBy' | 'finish'>> {
  const lastClaim = (ref: WorkRef) => deps.events.list(ref, 'ticket.started').at(-1)?.detail;
  const lastHolder = (ref: WorkRef) => {
    const holder = lastClaim(ref)?.holder;
    return typeof holder === 'string' ? holder : undefined;
  };
  const read = async (ref: WorkRef) => {
    const { state, stateReason, labels } = await deps.view(ref);
    const names = labels.map((label) => label.trim().toLowerCase());
    const external = names.includes(EXTERNAL_WORKER_LABEL);
    const live = deps.events.latest(ref, ['ticket.queued', 'ticket.started', 'ticket.closed']) === 'ticket.started';
    const holder = external && names.includes(CLAIMED) && live ? lastHolder(ref) : undefined;
    return { state, stateReason, names, external, holder };
  };
  /* Two agents may ask at once, and GitHub's labels cannot say who was first. */
  const locked = <T>(ref: WorkRef, work: () => Promise<T>) =>
    withJobDispatchLock(`outside:${ref.repo.toLowerCase()}#${ref.issue}`, work);

  return {
    claim: (ref, who) =>
      locked(ref, async () => {
        const { state, names, external, holder } = await read(ref);
        if (state === 'closed') return 'closed';
        if (holder) return holder === who ? 'claimed' : 'taken';
        if (names.some((name) => HELD.test(name))) return 'held';
        /* A claim that broke off half way left both labels and no holder. */
        const free = external ? [...WAITING, CLAIMED] : WAITING;
        if (names.some((name) => name.startsWith('pc:') || (name.startsWith('agent:') && !free.includes(name))))
          return 'taken';
        await deps.issues.ensureLabel(ref.repo, CLAIMED);
        await deps.issues.ensureLabel(ref.repo, EXTERNAL_WORKER_LABEL, '6f42c1', 'an agent from outside has this');
        await deps.issues.addLabels(ref.repo, ref.issue, [CLAIMED, EXTERNAL_WORKER_LABEL]);
        for (const label of WAITING)
          if (names.includes(label)) await deps.issues.removeLabel(ref.repo, ref.issue, label);
        deps.events.record(ref, 'ticket.started', { holder: who, marked: !external });
        return 'claimed';
      }),

    claimedBy: async (ref) => {
      const { state, holder } = await read(ref);
      return state === 'open' ? holder : undefined;
    },

    finish: (ref, who) =>
      locked(ref, async () => {
        const { state, stateReason, holder } = await read(ref);
        if (state === 'closed') return stateReason === 'completed' && lastHolder(ref) === who ? 'finished' : 'closed';
        if (holder !== who) return 'not_claimed';
        await deps.request('PATCH /repos/{owner}/{repo}/issues/{issue_number}', {
          ...split(ref),
          issue_number: ref.issue,
          state: 'closed',
          state_reason: 'completed',
        });
        /* Opened again, it is for anybody, unless it was for an agent from outside before this claim. */
        const ours = lastClaim(ref)?.marked === false ? [CLAIMED] : [CLAIMED, EXTERNAL_WORKER_LABEL];
        for (const label of ours) await deps.issues.removeLabel(ref.repo, ref.issue, label);
        return 'finished';
      }),
  };
}
