import { useQuery } from '@tanstack/react-query';
import { ApiError } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { useCheckStands } from '../../routes/admin/last-answer';
import { readList } from '../../lib/api/read-list';

export function useAdminReviewGames(creatorId: string | undefined, admin: boolean) {
  const { data: session } = useSession();
  const queryKey = ['admin-review-games', creatorId, session?.session?.id];
  const query = useQuery({
    queryKey,
    enabled: Boolean(creatorId && session?.user.id === creatorId) && admin,
    queryFn: async () => {
      try {
        return await readList<{ games: { id: string; title: string; ownerId: string; slug: string | null }[] }>(
          '/me/review-games',
        );
      } catch (error) {
        if (error instanceof ApiError && error.status === 403) return null;
        throw error;
      }
    },
    refetchInterval: 30_000,
    refetchOnMount: 'always',
    // `refetchOnMount` is not enough for a page that learns who it is for only after it has opened.
    staleTime: 0,
    retry: false,
  });
  const stands = useCheckStands(JSON.stringify(queryKey), query, query.isSuccess && query.isFetchedAfterMount);
  return { ...query, data: admin && creatorId && session?.user.id === creatorId && stands ? query.data : null };
}
