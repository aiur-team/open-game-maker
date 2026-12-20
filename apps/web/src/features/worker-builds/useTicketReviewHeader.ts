import { useSession } from '../../lib/api/session';
import { useGames } from '../../routes/games/useGames';
import { useTasks } from '../game-menu/useTasks';
import type { ConversationTarget } from './review-conversation-target';

/** Read the same cached game and request feed as the existing menu. A ticket shows only the requests elsewhere. */
export function useTicketReviewHeader(ticket: ConversationTarget, creatorId?: string) {
  const { data: session } = useSession();
  const owner = creatorId && session?.user?.id === creatorId ? creatorId : undefined;
  const gameId = 'source' in ticket ? undefined : ticket.gameId;
  const games = useGames(owner && gameId ? 'creator' : undefined);
  const { tasks } = useTasks(owner && gameId ? owner : undefined, session?.session?.id);
  const game = Array.isArray(games.data) ? games.data.find(({ id }) => id === gameId) : undefined;
  const count = tasks.filter(
    ({ identity }) => identity.source !== 'game' || identity.game_id !== gameId || identity.ticket !== ticket.ticket,
  ).length;
  return { game, count };
}
