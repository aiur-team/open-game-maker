import { useQuery } from '@tanstack/react-query';
import { api, ApiError } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { useCheckStands } from '../../routes/admin/last-answer';

export function useAdminReviewGames(creatorId: string | undefined, admin: boolean) {
  const { data: session } = useSession();
  const queryKey = ['admin-review-games', creatorId, session?.session?.id];
  const query = useQuery({
    queryKey,
    enabled: Boolean(creatorId && session?.user.id === creatorId) && admin,
    queryFn: async () => {
      try {
        return await api<{ games: { id: string; title: string; ownerId: string; slug: string | null }[] }>(
          '/me/review-games',
        );
      } catch (error) {
        if (error instanceof ApiError && error.status === 403) return null;
        throw error;
      }
    },
    refetchInterval: 30_000,
    refetchOnMount: 'always',
    retry: false,
  });
  const stands = useCheckStands(JSON.stringify(queryKey), query, query.isSuccess && query.isFetchedAfterMount);
  return { ...query, data: admin && creatorId && session?.user.id === creatorId && stands ? query.data : null };
}
