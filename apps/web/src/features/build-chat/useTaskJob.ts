import type { MemberJob } from '@ogm/contracts';
import { useSession } from '../../lib/api/session';
import { useAdminMe } from '../../routes/admin/api';
import { isTerminal, useMyJobs } from './jobs';

type Task = { gameId: string; ticket: string };

/** The build behind a task: the one still running, else the newest. */
export function taskJob(jobs: readonly MemberJob[], task: Task | undefined) {
  const own = jobs.filter((job) => job.gameId === task?.gameId && String(job.aiurIssueNumber) === task.ticket);
  const newest = (left: MemberJob, right: MemberJob) => (right.createdAt > left.createdAt ? right : left);
  return own.find((job) => !isTerminal(job.state)) ?? (own.length ? own.reduce(newest) : undefined);
}

/**
 * The creator's own build behind a task, unless the caller already has one. `ready` turns true once that is known, so
 * the chat opens with its final message bar and never swaps it under a draft.
 */
export function useTaskJob(task: Task | undefined, given?: MemberJob) {
  const look = task !== undefined && !given;
  const { data: session } = useSession();
  const principal = useAdminMe(look && Boolean(session?.user));
  const mine = useMyJobs(look);
  return {
    job: given ?? taskJob(mine.jobs, task),
    ready: !look || !session?.user || (principal.isFetchedAfterMount && !mine.isLoading),
  };
}
