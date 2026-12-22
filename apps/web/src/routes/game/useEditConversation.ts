import { useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { gameJobsQueryKey, isTerminal } from '../../features/build-chat/jobs';
import { needsChatConfirmation } from '../../features/build-chat/useChatConfirmation';
import { listJobs } from '../../features/editor/api';
import { useSession } from '../../lib/api/session';
import { ApiError } from '../../lib/api/client';
import { pollWithAccess } from '../../lib/api/poll-access';

export function useEditConversation(gameId: string, branchId: string, canEdit = false, canReadJobs = canEdit) {
  const { data: session } = useSession();
  const scope = JSON.stringify([gameId, branchId, session?.user?.id, session?.session?.id, canEdit, canReadJobs]);
  const viewId = useId();
  const identity = useRef({ scope, generation: 0 });
  if (identity.current.scope !== scope) identity.current = { scope, generation: identity.current.generation + 1 };
  const generation = identity.current.generation;
  const previousJob = useRef<{ generation: number; id: string } | undefined>(undefined);
  if (previousJob.current?.generation !== generation) previousJob.current = undefined;
  const [admission, setAdmission] = useState<{ generation: number; id: string }>();
  const admittedJobId = admission?.generation === generation ? admission.id : undefined;
  const jobs = useQuery({
    queryKey: [...gameJobsQueryKey(gameId), session?.session?.id, viewId, generation],
    queryFn: () =>
      pollWithAccess(session?.session?.id, `/jobs?gameId=${encodeURIComponent(gameId)}`, () => listJobs(gameId)),
    enabled: gameId !== '' && canReadJobs,
    retry: false,
    refetchInterval: ({ state }) =>
      state.error instanceof ApiError && [401, 403].includes(state.error.status) ? false : 30_000,
  });
  // The chat confirms a missing sign-in in place, so a running task stays open under it. Without one it asks first: a
  // task started elsewhere since the last read would get a second one beside it.
  const signInMissing = needsChatConfirmation(jobs.error);
  const rows =
    canReadJobs && jobs.isFetchedAfterMount && (jobs.isSuccess || signInMissing) ? jobs.data?.jobs : undefined;
  const accessible = rows?.filter(
    (job) => job.gameId === gameId && job.branchId === branchId && (canEdit || job.creatorId === session?.user?.id),
  );
  const eligible = accessible?.filter((job) => !isTerminal(job.state));
  const job = admittedJobId
    ? eligible?.find((item) => item.id === admittedJobId)
    : eligible?.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  if (job) previousJob.current = { generation, id: job.id };
  const completed = accessible?.find(
    (item) => item.id === (admittedJobId ?? previousJob.current?.id) && isTerminal(item.state),
  );
  return {
    jobs,
    job,
    ticketJob: job ?? (completed?.state === 'done' ? completed : undefined),
    checkingJobs: canReadJobs && !rows && !jobs.isError,
    jobsError:
      (canEdit && !canReadJobs) ||
      (canReadJobs && jobs.isError && (signInMissing ? !job && ('sign_in' as const) : true)),
    retryJobs:
      canReadJobs && !(jobs.error instanceof ApiError && [401, 403].includes(jobs.error.status))
        ? () => void jobs.refetch()
        : undefined,
    admittedJobId: completed ? undefined : admittedJobId,
    completedJobId: completed?.id,
    onAdmitted: (id: string) => setAdmission({ generation, id }),
  };
}
