import { useQuery } from '@tanstack/react-query';
import type { HeaderPicture } from '../../components/glass';
import { useSession } from '../../lib/api/session';
import { blobUrl } from '../../lib/blob-url';
import { useGames } from '../../routes/games/useGames';
import type { StreamedChatMessage } from '../build-chat/stream';
import { commandImage } from '../game-menu/model';
import { taskFeedRows } from '../game-menu/taskFeedRows';
import { latestTaskImage, taskStill } from '../game-menu/taskImages';
import { taskImageQuery } from '../game-menu/useTaskImages';
import { useTasks } from '../game-menu/useTasks';
import type { ConversationTarget } from './review-conversation-target';
import { commandSource } from './review-command';
import { roundImage } from './ticket-thread';
import type { TicketDetailView } from './TicketDetail';
import { ticketRounds } from './ticket-rounds';
import { useTaskStills, type TaskRead } from './useTaskReads';

/** How many requests wait on the creator outside this task, from the menu's own feed. */
export function useRequestsElsewhere(target: ConversationTarget | undefined, creatorId?: string) {
  const { data: session } = useSession();
  const owner = creatorId && session?.user?.id === creatorId ? creatorId : undefined;
  const { tasks } = useTasks(owner, session?.session?.id);
  return tasks.filter(({ identity }) => {
    if (identity.ticket !== target?.ticket) return true;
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
 * The picture behind a task's title: the newest its agent took, posted in the chat or asked about. A task without one
 * has the game's own (Kevin 2026-12-22), which waits until that is known: it would only be swapped a moment later. The
 * creator's own uploads never count. What the creator chose, or an open request shows, comes before all of them, as in
 * the lists (issue 3758).
 */
export function useTaskPicture(
  target: ConversationTarget | undefined,
  creatorId: string | undefined,
  {
    read,
    detail,
    rows,
    canRead,
  }: {
    read: TaskRead;
    detail: { data?: TicketDetailView; failed: boolean };
    rows: readonly StreamedChatMessage[];
    /** Whether the viewer may see the task's reviews; undefined until that is known. */
    canRead: boolean | undefined;
  },
): HeaderPicture {
  const task = target && !('source' in target) ? target : undefined;
  const game = useGamePicture(creatorId && task?.gameId);
  const stills = useTaskStills(read);
  const { data: session } = useSession();
  const isAsked = read.enabled && canRead === true;
  const decided = useQuery(
    taskImageQuery(task ?? { gameId: '', ticket: '' }, creatorId, session?.session?.id, isAsked),
  );
  const first = canRead && !decided.isError ? latestTaskImage(decided.data?.media ?? []) : undefined;
  const feed = useTasks(
    task && canRead && session?.user?.id === creatorId ? creatorId : undefined,
    session?.session?.id,
  );
  /* Questions that wait: the server's answer knows the rounds only. */
  const questions = taskFeedRows(feed.tasks)
    .commands.filter((command) => commandSource(command) === task?.gameId && command.ticket === task?.ticket)
    .map((command) => ({ key: command.decision_id, title: '', sub: '', command, ...commandImage(command) }));
  const shown = taskStill(first?.from ? first : undefined, questions);
  const rounds = useQuery(ticketRounds(task?.gameId, task?.ticket, creatorId));
  const asked = (rounds.data?.rounds ?? [])
    .map((round) => ({ url: roundImage(round), at: round.postedAt }))
    .filter(({ url }) => url);
  const taken = [
    ...rows.map(({ actor, kind, media, at }) => ({
      url: actor !== 'creator' && kind === 'image' ? blobUrl(media?.id) : undefined,
      at,
    })),
    ...(detail.data?.media ?? []).map(({ kind, blobId, capturedAt }) => ({
      url: kind === 'image' ? blobUrl(blobId) : undefined,
      at: capturedAt,
    })),
    ...(stills.data?.stills ?? []).map(({ blobId, at }) => ({ url: blobUrl(blobId), at })),
    ...(canRead ? asked : []),
  ].filter(({ url }) => url);
  const time = (at: string | null | undefined) => Date.parse(at ?? '') || 0;
  const newest = taken.reduce<(typeof taken)[number] | undefined>(
    (best, picture) => (!best || time(picture.at) >= time(best.at) ? picture : best),
    undefined,
  );
  const loading = [detail, stills].some(({ data, failed }) => !data && !failed) || (isAsked && decided.isPending);
  if (shown && !(isAsked && decided.isPending)) return { image: shown };
  if (read.enabled && (loading || (!newest && (rounds.isPending || (canRead === undefined && asked.length > 0)))))
    return {};
  return newest ? { image: newest.url } : game;
}
