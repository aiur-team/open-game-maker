import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';

import type { MemberBudgetStatus, MemberJob } from '@ogm/contracts';

import { queryClient } from '../../app/query';
import { api, ApiError, type ApiInit } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { pollWithAccess } from '../../lib/api/poll-access';
import { useAdminMe } from '../../routes/admin/api';
import { subscribeNotification } from '../../lib/notify';

type GameSummary = {
  id: string;
  ownerId: string;
  title?: string;
  slug?: string | null;
  live?: boolean;
  coverUrl?: string | null;
};
type JobsData = { jobs: MemberJob[]; games: GameSummary[] };
const EMPTY_JOBS: MemberJob[] = [];
const EMPTY_GAMES: GameSummary[] = [];

export const myJobsQueryKey = ['build-chat', 'jobs'] as const;
export const gameJobsQueryKey = (gameId: string) => ['game-jobs', gameId] as const;

export function useMyJobs(enabled = true) {
  const { data: session } = useSession();
  const creatorId = session?.user.id;
  const principal = useAdminMe(enabled && Boolean(creatorId));
  const permitted = Boolean(
    enabled &&
    creatorId &&
    principal.attested &&
    principal.data?.capability === 'creator' &&
    principal.data.platformRole !== 'qa',
  );
  const query = useQuery({
    queryKey: [...myJobsQueryKey, creatorId, session?.session?.id],
    enabled: permitted,
    queryFn: () => fetchMyJobs(creatorId!, session?.session?.id),
    refetchInterval: ({ state }) =>
      (state.data as JobsData | undefined)?.jobs.some((job) => !isTerminal(job.state)) ? 30_000 : false,
  });

  useEffect(() => subscribeNotification(refreshJobsForNotification), []);

  const jobs = permitted ? (query.data?.jobs ?? EMPTY_JOBS) : EMPTY_JOBS;
  return {
    ...query,
    data: permitted ? query.data : undefined,
    jobs,
    games: permitted ? (query.data?.games ?? EMPTY_GAMES) : EMPTY_GAMES,
    active: jobs.filter((job) => !isTerminal(job.state)),
  };
}

export function useBudgetUnitLabel(): string {
  const { data } = useQuery({
    queryKey: ['build-chat', 'budget-unit'],
    queryFn: async () => {
      try {
        return (await api<MemberBudgetStatus>('/budget/status')).unitLabel;
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return 'coins';
        throw error;
      }
    },
    retry: false,
    staleTime: 60_000,
  });
  return data ?? 'coins';
}

export async function cancelJob(
  jobId: string,
  options?: Pick<ApiInit, 'reauthenticate' | 'expectedUserId'>,
): Promise<void> {
  await api(`/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST', reauthenticate: true, ...options });
  await queryClient.invalidateQueries({ queryKey: myJobsQueryKey });
}

// Pause and resume reach the ticket's agent through the game's aiur daemon (gm build pause|resume).
export async function setJobPaused(jobId: string, paused: boolean): Promise<void> {
  await api(`/jobs/${encodeURIComponent(jobId)}/${paused ? 'pause' : 'resume'}`, {
    method: 'POST',
    reauthenticate: true,
  });
  await queryClient.invalidateQueries({ queryKey: myJobsQueryKey });
}

export function refreshJobsForNotification(
  kind: 'build.done' | 'job.started' | 'intake.report' | 'review.reminder' | 'review.ready' | 'energy.reminder',
): void {
  if (kind === 'build.done' || kind === 'job.started') {
    void queryClient.invalidateQueries({ queryKey: myJobsQueryKey });
  }
}

export async function fetchMyJobs(creatorId: string, sessionId?: string): Promise<JobsData> {
  const { games } = await api<{ games: GameSummary[] }>('/games');
  const owned = games.filter((game) => game.ownerId === creatorId);
  const results = await Promise.allSettled(
    owned.map(({ id }) => {
      const path = `/jobs?gameId=${encodeURIComponent(id)}`;
      return pollWithAccess(sessionId, path, () => api<JobsData>(path));
    }),
  );
  const pages = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
  if (owned.length > 0 && pages.length === 0) {
    const failed = results.find(
      (result): result is PromiseRejectedResult =>
        result.status === 'rejected' && !(result.reason instanceof ApiError && result.reason.status === 403),
    );
    if (failed) throw failed.reason;
  }
  return {
    games,
    jobs: pages
      .flatMap(({ jobs }) => jobs)
      .filter((job) => job.creatorId === creatorId)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)),
  };
}

export function isTerminal(state: MemberJob['state']): boolean {
  return state === 'done' || state === 'failed' || state === 'cancelled';
}
