import type { MemberJob, ReapplyReport } from '@ogm/contracts/browser';

import type { DesignSnapshot, OptionalCapability } from './api';

export function readyBuildSignal(jobs: readonly MemberJob[], branch: string): string | undefined {
  const ready = [...jobs]
    .filter((job) => job.branchId === branch && (job.stage === 'ready' || job.state === 'done'))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0];
  return ready === undefined ? undefined : `${ready.id}:${ready.updatedAt}:${ready.stage ?? ready.state}`;
}

export type BuildChange =
  | { kind: 'same' }
  | { kind: 'switch'; snapshot: DesignSnapshot }
  | { kind: 'review'; snapshot: DesignSnapshot; report: ReapplyReport };

/** How many of the maker's changes the new build has no place for. What it was asked to change is gone on purpose. */
export const lostChanges = ({ dropped }: ReapplyReport) =>
  dropped.filter(({ reason }) => reason !== 'superseded_by_job').length;

/** Whether the maker has to pick a value. */
export const hasChoice = ({ needsChoice, conflicts }: ReapplyReport) => needsChoice.length + conflicts.length > 0;

/** Whether the card has something to say: a choice, or a change of theirs that is lost. */
export const needsReview = (report: ReapplyReport) => hasChoice(report) || lostChanges(report) > 0;

export async function inspectBuildChange(
  current: DesignSnapshot,
  next: DesignSnapshot,
  getReapply: () => Promise<OptionalCapability<ReapplyReport>>,
): Promise<BuildChange> {
  if (current.buildId === next.buildId) return { kind: 'same' };
  const capability = await getReapply();
  return capability.available && needsReview(capability.value)
    ? { kind: 'review', snapshot: next, report: capability.value }
    : { kind: 'switch', snapshot: next };
}
