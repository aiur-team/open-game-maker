import { useQuery } from '@tanstack/react-query';
import { useSession } from '../../lib/api/session';
import { blobUrl } from '../../lib/blob-url';
import { useGames } from '../../routes/games/useGames';
import type { StreamedChatMessage } from '../build-chat/stream';
import { useTasks } from '../game-menu/useTasks';
import type { ConversationTarget } from './review-conversation-target';
import { roundImage } from './ticket-thread';
import type { TicketDetailView } from './TicketDetail';
import { ticketRounds } from './ticket-rounds';

/** How many requests wait on the creator outside this task, from the menu's own feed. */
export function useRequestsElsewhere(target: ConversationTarget, creatorId?: string) {
  const { data: session } = useSession();
  const owner = creatorId && session?.user?.id === creatorId ? creatorId : undefined;
  const { tasks } = useTasks(owner, session?.session?.id);
  return tasks.filter(({ identity }) => {
    if (identity.ticket !== target.ticket) return true;
    return 'source' in target
      ? identity.source !== 'core' || identity.daemon !== (target.daemon ?? 'core')
      : identity.source !== 'game' || identity.game_id !== target.gameId;
  }).length;
}

/**
 * The picture that goes with a task's title: the newest its agent took, posted in the chat or asked about. Until there
 * is one the game's cover, with its logo, stands in. The creator's own uploads never count.
 */
export function useTaskPicture(
  target: ConversationTarget | undefined,
  creatorId: string | undefined,
  { detail, rows, canRead }: { detail?: TicketDetailView; rows: readonly StreamedChatMessage[]; canRead: boolean },
) {
  const task = target && !('source' in target) ? target : undefined;
  const games = useGames(creatorId && task ? 'creator' : undefined);
  const rounds = useQuery(ticketRounds(task?.gameId, task?.ticket, creatorId));
  const taken = [
    ...rows.map(({ actor, kind, media, at }) => ({
      url: actor !== 'creator' && kind === 'image' ? blobUrl(media?.id) : undefined,
      at,
    })),
    ...(detail?.media ?? []).map(({ kind, blobId, capturedAt }) => ({
      url: kind === 'image' ? blobUrl(blobId) : undefined,
      at: capturedAt,
    })),
    ...(canRead ? (rounds.data?.rounds ?? []) : []).map((round) => ({ url: roundImage(round), at: round.postedAt })),
  ].filter(({ url }) => url);
  const time = (at: string | null | undefined) => Date.parse(at ?? '') || 0;
  const newest = taken.reduce<(typeof taken)[number] | undefined>(
    (best, picture) => (!best || time(picture.at) >= time(best.at) ? picture : best),
    undefined,
  );
  const game = Array.isArray(games.data) ? games.data.find(({ id }) => id === task?.gameId) : undefined;
  return newest?.url ? { image: newest.url } : { image: game?.coverUrl ?? undefined, cover: true };
}
