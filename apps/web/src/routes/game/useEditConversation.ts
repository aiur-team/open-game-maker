import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { gameJobsQueryKey, isTerminal } from '../../features/build-chat/jobs';
import { listJobs } from '../../features/editor/api';
import { useSession } from '../../lib/api/session';
import { ApiError } from '../../lib/api/client';
import { pollWithAccess } from '../../lib/api/poll-access';

export function useEditConversation(gameId: string, branchId: string, canEdit = false, canReadJobs = canEdit) {
  const { data: session } = useSession();
  const jobs = useQuery({
    queryKey: [...gameJobsQueryKey(gameId), session?.session?.id],
    queryFn: () =>
      pollWithAccess(session?.session?.id, `/jobs?gameId=${encodeURIComponent(gameId)}`, () => listJobs(gameId)),
    enabled: gameId !== '' && canReadJobs,
    retry: false,
    refetchInterval: ({ state }) =>
      state.error instanceof ApiError && [401, 403].includes(state.error.status) ? false : 30_000,
  });
  const rows = jobs.data?.jobs;
  const [admittedJobId, setAdmittedJobId] = useState<string>();
  const previousJob = useRef<string | undefined>(undefined);
  useEffect(() => {
    setAdmittedJobId(undefined);
    previousJob.current = undefined;
  }, [gameId, branchId]);
  const eligible = rows?.filter(
    (job) => job.branchId === branchId && (canEdit || job.creatorId === session?.user?.id) && !isTerminal(job.state),
  );
  const job =
    eligible?.find((item) => item.id === admittedJobId) ??
    eligible?.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  if (job) previousJob.current = job.id;
  const completed = rows?.find((item) => item.id === (admittedJobId ?? previousJob.current) && isTerminal(item.state));
  return {
    jobs,
    job,
    admittedJobId: completed ? undefined : admittedJobId,
    completedJobId: completed?.id,
    onAdmitted: setAdmittedJobId,
  };
}
