import type { MemberJob } from '@ogm/contracts';
import { useQueries, useQuery, type Query } from '@tanstack/react-query';
import { api } from '../../lib/api/client';
import { pollWithAccess } from '../../lib/api/poll-access';
import { useMyJobs } from '../../features/build-chat/jobs';
import { useAdminReviewGames } from '../../features/worker-builds/useAdminReviewGames';
import type { WorkerBuild } from '../../features/worker-builds/BuildTracker';
import { useSession } from '../../lib/api/session';
import { useAdminMe } from '../admin/api';
import { untilAnswered, useCheckStands } from '../admin/last-answer';
import type { Round } from '../review/RoundReviews';

/** Whose activity this account may see: its own games, or every game for an administrator. */
export function useActivityGames() {
  const { data: session } = useSession();
  const principal = useAdminMe(Boolean(session));
  const creatorId =
    principal.attested && principal.data?.capability === 'creator' && principal.data.platformRole !== 'qa'
      ? session?.user.id
      : undefined;
  const admin = principal.data?.platformRole === 'admin' || principal.data?.platformRole === 'maintainer';
  const allGames = useAdminReviewGames(creatorId, Boolean(creatorId && admin));
  const jobs = useMyJobs(Boolean(creatorId));
  // A refresh without an answer leaves the list, and the chat opened from it, as they were (#3825).
  const known = useCheckStands(JSON.stringify([creatorId, session?.session?.id]), jobs, !jobs.isError);
  const own = known ? jobs.games.filter((game) => game.ownerId === creatorId) : [];
  const visible: { id: string; title?: string; slug?: string | null; coverUrl?: string | null }[] = creatorId
    ? admin
      ? (allGames.data?.games ?? own)
      : own
    : [];
  const games = visible.map(({ id, title, slug, coverUrl }) => ({ id, title: title ?? id, slug, coverUrl }));
  return { session, creatorId, admin, allGames, jobs, games };
}

/** The jobs behind that activity: an administrator's come game by game, everyone else's are their own. */
export function useActivityJobs(
  games: { id: string }[],
  { session, creatorId, allGames, jobs }: Omit<ReturnType<typeof useActivityGames>, 'admin' | 'games'>,
) {
  const adminJobs = useQuery({
    queryKey: ['activity-jobs', creatorId, games.map((game) => game.id)],
    enabled: Boolean(creatorId && allGames.data),
    queryFn: async () => ({
      jobs: (
        await Promise.all(
          games.map((game) => {
            const path = `/jobs?gameId=${encodeURIComponent(game.id)}`;
            return pollWithAccess(session?.session?.id, path, () => api<{ jobs: MemberJob[] }>(path));
          }),
        )
      ).flatMap((page) => page.jobs),
    }),
    refetchInterval: 30_000,
    retry: false,
  });
  const scope = JSON.stringify([creatorId, session?.session?.id, games.map((game) => game.id)]);
  const known = useCheckStands(scope, adminJobs, !adminJobs.isError);
  const list = allGames.data ? (known ? (adminJobs.data?.jobs ?? []) : []) : jobs.jobs;
  return { adminJobs, list };
}

/** The pictures and questions of the reviews behind that activity, page by page. */
export function useActivityArtifacts(pages: { gameId: string; page: number }[], creatorId?: string, busy = false) {
  return useQueries({
    queries: pages.map(({ gameId, page }) => ({
      queryKey: ['activity-artifacts', creatorId, gameId, page],
      enabled: Boolean(creatorId),
      queryFn: () =>
        api<{ rounds: Round[] }>(
          `/games/${encodeURIComponent(gameId)}/review-rounds?includeGameplay=1&activity=1&activityOffset=${page * 20}`,
        ),
      retry: false,
      refetchInterval: (query: Query<unknown>) => untilAnswered(query) || (busy ? 60_000 : 300_000),
    })),
  });
}

export type Bucket = 'you' | 'work' | 'next';

/* A task that waits is `queued` from the work runner and `todo` from aiur. */
const WAITING = ['queued', 'todo', 'parked', 'error'];
export const workerBucket = ({ state = '' }: Pick<WorkerBuild, 'state'>): Bucket =>
  state === 'human-review' ? 'you' : WAITING.includes(state) ? 'next' : 'work';

export const jobBucket = (job: MemberJob): Bucket =>
  ['queued', 'admitted', 'filed'].includes(job.state) ||
  job.stage === 'parked' ||
  job.stage === 'paused' ||
  job.stage === 'out_of_budget'
    ? 'next'
    : 'work';
