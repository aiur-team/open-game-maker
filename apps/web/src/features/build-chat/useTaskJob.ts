import { useRef } from 'react';
import type { MemberJob } from '@ogm/contracts';
import { useSession } from '../../lib/api/session';
import { useAdminMe } from '../../routes/admin/api';
import { isTerminal, useMyJobs } from './jobs';

type Task = { gameId: string; ticket: string };
const NONE: readonly MemberJob[] = [];

/** The build behind a task: the one still running, else the newest. */
export function taskJob(jobs: readonly MemberJob[], task: Task | undefined) {
  const own = jobs.filter((job) => job.gameId === task?.gameId && String(job.aiurIssueNumber) === task.ticket);
  const newest = (left: MemberJob, right: MemberJob) => (right.createdAt > left.createdAt ? right : left);
  return own.find((job) => !isTerminal(job.state)) ?? (own.length ? own.reduce(newest) : undefined);
}

/**
 * The build behind an open task: one of the caller's, else the creator's own. `ready` turns true once that is known, and
 * the answer then stands while the task is open. A failed poll that hides the build, or a build that starts later, would
 * otherwise swap the message bar under a draft.
 */
export function useTaskJob(task: Task | undefined, jobs: readonly MemberJob[] = NONE, jobsLoading = false) {
  const given = taskJob(jobs, task);
  const look = task !== undefined && !given;
  const { data: session } = useSession();
  const user = session?.user?.id;
  const principal = useAdminMe(look && Boolean(user));
  const mine = useMyJobs(look);
  const known = !jobsLoading && (!look || !user || (principal.isFetchedAfterMount && !mine.isLoading));
  // Another account, or one that may no longer create, starts over.
  const barred = principal.attested && principal.data?.capability !== 'creator';
  const reader = barred ? undefined : user;
  const answer = useRef<{ reader?: string; job?: MemberJob }>(undefined);
  if (answer.current && answer.current.reader !== reader) answer.current = undefined;
  if (known) answer.current ??= { reader, job: given ?? taskJob(mine.jobs, task) };
  const kept = answer.current?.job;
  if (kept) answer.current!.job = [...jobs, ...mine.jobs].find(({ id }) => id === kept.id) ?? kept;
  return { job: answer.current?.job, ready: answer.current !== undefined };
}
