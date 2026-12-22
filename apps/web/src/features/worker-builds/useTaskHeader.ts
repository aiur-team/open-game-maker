import { useQuery } from '@tanstack/react-query';
import type { HeaderPicture } from '../../components/glass';
import { useSession } from '../../lib/api/session';
import { blobUrl } from '../../lib/blob-url';
import { useGames } from '../../routes/games/useGames';
import type { StreamedChatMessage } from '../build-chat/stream';
import { useTasks } from '../game-menu/useTasks';
import type { ConversationTarget } from './review-conversation-target';
import { roundImage } from './ticket-thread';
import type { TicketDetailView } from './TicketDetail';
import { ticketRounds } from './ticket-rounds';
import { useTaskStills, type TaskRead } from './useTaskReads';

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

/** A game's own picture: its cover, with its logo where the cover has none painted in. */
export function useGamePicture(gameId: string | undefined): HeaderPicture {
  const { data: session } = useSession();
  const games = useGames(session?.user && gameId ? 'creator' : undefined);
  const game = Array.isArray(games.data) ? games.data.find(({ id }) => id === gameId) : undefined;
  return { image: game?.coverUrl ?? undefined, logo: (!game?.logoInArt && game?.logoUrl) || undefined };
}

/**
 * The picture behind a task's title: the newest its agent took, posted in the chat or asked about. Until there is one
 * the game's own stands in (Kevin 2026-12-22). The creator's own uploads never count.
 */
export function useTaskPicture(
  target: ConversationTarget | undefined,
  creatorId: string | undefined,
  {
    read,
    detail,
    rows,
    canRead,
  }: { read: TaskRead; detail?: TicketDetailView; rows: readonly StreamedChatMessage[]; canRead: boolean },
): HeaderPicture {
  const task = target && !('source' in target) ? target : undefined;
  const game = useGamePicture(creatorId && task?.gameId);
  const stills = useTaskStills(read);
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
    ...(stills.data?.stills ?? []).map(({ blobId, at }) => ({ url: blobUrl(blobId), at })),
    ...(canRead ? (rounds.data?.rounds ?? []) : []).map((round) => ({ url: roundImage(round), at: round.postedAt })),
  ].filter(({ url }) => url);
  const time = (at: string | null | undefined) => Date.parse(at ?? '') || 0;
  const newest = taken.reduce<(typeof taken)[number] | undefined>(
    (best, picture) => (!best || time(picture.at) >= time(best.at) ? picture : best),
    undefined,
  );
  return newest ? { image: newest.url } : game;
}
