import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from '../../lib/api/session';
import { api } from '../../lib/api/client';
import type { MemberJob } from '@ogm/contracts/browser';
import { conversationJobQueryKey, useConversation } from '../build-chat/conversation';
import { taskChatJob } from './taskChatJob';
import { useDock } from '../build-chat/dock';
import type { WorkerBuild } from '../worker-builds/worker-build';
import { useWorkerReviews, type WorkerReview } from '../worker-builds/useWorkerReviews';
import { gameRounds } from '../worker-builds/ticket-rounds';
import { usePastTickets } from '../worker-builds/usePastTickets';
import { useOpenWork, withOpenWork } from '../worker-builds/useOpenWork';
import { useWorkers } from '../worker-builds/useWorkers';
import { type TaskContext, type TaskScope } from './taskScopes';
import { TASK_PICTURE_KEY, useTaskImages, type Ticket } from './useTaskImages';
import { useTaskScopeData } from './useTaskScopeData';
import { taskFeedRows } from './taskFeedRows';
import type { useTasks } from './useTasks';

type Input = {
  gameId?: string;
  creatorId?: string;
  commandPrincipal?: string;
  editorGameId?: string;
  games: readonly { id: string }[];
  ownedGames: readonly { id: string }[];
  linked: boolean;
  jobs: readonly MemberJob[];
  workers: WorkerBuild[];
  reviews: readonly WorkerReview[];
  taskFeed: ReturnType<typeof useTasks>;
  error: boolean;
  incomplete: boolean;
};

/** What Try again reads once more. */
export const TASK_LIST_KEYS = [
  'tasks',
  'open-work',
  'game-workers',
  'completed-tickets',
  'game-review-rounds',
  'game-previews',
  'task-review-history',
  'task-review-preview',
];

export function useTaskListData(input: Input) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<TaskContext>();
  const [activeScope, setActiveScope] = useState<TaskScope>('all');
  const [visibleTickets, setVisibleTickets] = useState<Ticket[]>([]);
  const { data: session } = useSession();
  const client = useQueryClient();
  const listOpen = open || input.linked;
  const fromPage = useTaskChatContext(input.jobs, input.creatorId, session?.session?.id, input.gameId);
  const selected = chosen ?? fromPage;
  const permitted = new Set([
    ...input.games.map((game) => game.id),
    ...(input.editorGameId ? [input.editorGameId] : []),
    ...input.taskFeed.tasks.flatMap((task) => (task.identity.source === 'game' ? [task.identity.game_id] : [])),
  ]);
  const context = selected && permitted.has(selected.gameId) ? selected : undefined;
  useEffect(() => {
    if (chosen && !permitted.has(chosen.gameId)) setChosen(undefined);
  }, [chosen, [...permitted].sort().join('\0')]);
  const needsOther = Boolean(
    input.gameId &&
    listOpen &&
    (activeScope === 'all' ||
      (context && context.gameId !== input.gameId) ||
      (input.editorGameId && !input.games.some((game) => game.id === input.editorGameId))),
  );
  const taskGames = [
    ...input.games,
    ...(input.editorGameId && !input.games.some((game) => game.id === input.editorGameId)
      ? [{ id: input.editorGameId }]
      : []),
  ];
  const otherReviews = useWorkerReviews(needsOther ? taskGames : [], input.creatorId, input.taskFeed.tasks);
  const otherWorkers = useWorkers(needsOther ? input.ownedGames : [], undefined, input.creatorId);
  const past = usePastTickets(listOpen ? pastGames(activeScope, input.ownedGames, context) : [], input.creatorId);
  // A saved answer doesn't say which round it was. The game's newest rounds do.
  const rounds = useQuery(
    gameRounds(listOpen && activeScope === 'game' ? context?.gameId : undefined, input.creatorId),
  );
  const canReadLedger = Boolean(input.commandPrincipal && !input.taskFeed.denied);
  const scope = useTaskScopeData(
    activeScope === 'chat' ? context : undefined,
    input.creatorId,
    listOpen,
    canReadLedger,
  );
  const openWork = useOpenWork(input.creatorId, session?.session?.id, listOpen);
  const agents = needsOther && !otherWorkers.loading ? otherWorkers.workers : input.workers;
  const visibleReviews = needsOther && !otherReviews.loading ? otherReviews.reviews : input.reviews;
  const { reviews, commands, decisions } = taskFeedRows(input.taskFeed.tasks, visibleReviews);
  /* A request that came or went changes its task's picture: the next one, the choice, or the one before. */
  const requests = JSON.stringify(input.taskFeed.tasks.map(({ identity }) => identity));
  const pictured = useRef(requests);
  useEffect(() => {
    if (pictured.current === requests) return;
    pictured.current = requests;
    void client.invalidateQueries({ queryKey: [TASK_PICTURE_KEY] });
  }, [requests, client]);
  const taskImages = useTaskImages(
    visibleTickets.filter((ticket) => permitted.has(ticket.gameId)),
    input.creatorId,
    listOpen,
  );
  return {
    onOpenChange(next: boolean) {
      setOpen(next);
      if (!next) setChosen(undefined);
    },
    props: {
      workers: withOpenWork(agents, openWork.work),
      pastTasks: past.tickets,
      unreadTasks: openWork.error ? 'every open task' : past.error ? 'past tasks' : undefined,
      gameRounds: rounds.data?.rounds,
      reviews,
      commands,
      targets: [],
      decisions,
      sessions: [],
      entryGameId: input.gameId,
      scopeContext: context,
      taskImages,
      history: scope.history,
      historyLoading: scope.historyLoading,
      historyError: scope.historyError,
      onRetryHistory: scope.retryHistory,
      onContextChange: setChosen,
      authorizedGames: [...permitted],
      sessionId: session?.session?.id,
      canReadLedger,
      onScopeChange: setActiveScope,
      onVisibleTicketsChange: setVisibleTickets,
      error: input.error || Boolean(needsOther && (otherWorkers.unread || otherReviews.error)),
      incomplete: input.incomplete || Boolean(needsOther && (otherWorkers.loading || otherReviews.loading)),
      onRetry: () => {
        for (const key of TASK_LIST_KEYS) void client.invalidateQueries({ queryKey: [key] });
      },
    },
  };
}

/** The games whose finished tasks a scope lists. One chat is one task, which has no list of its own. */
function pastGames(scope: TaskScope, owned: readonly { id: string }[], context: TaskContext | undefined) {
  if (scope === 'chat') return [];
  if (scope === 'all') return owned;
  return context ? [{ id: context.gameId }] : [];
}

function useTaskChatContext(
  jobs: readonly MemberJob[],
  creatorId?: string,
  sessionId?: string,
  gameId?: string,
): TaskContext | undefined {
  const dockJobId = useDock((state) => (state.view === 'chat' ? state.openJobId : undefined));
  const draft = useDock((state) => (state.view === 'chat' ? state.draft : undefined));
  const conversationJobId = useConversation((state) => state.jobId);
  const conversation = useQuery<MemberJob>({
    queryKey: [...conversationJobQueryKey(conversationJobId ?? ''), creatorId, sessionId],
    enabled: false,
    queryFn: () => api<MemberJob>(`/jobs/${encodeURIComponent(conversationJobId!)}`, { expectedUserId: creatorId }),
  });
  const job = taskChatJob(jobs, conversationJobId, dockJobId, draft, conversation.data);
  const fromPage = job
    ? {
        gameId: job.gameId,
        ...(job.aiurIssueNumber != null ? { ticket: String(job.aiurIssueNumber) } : {}),
        title: job.plan.title,
        jobId: job.id,
      }
    : gameId
      ? { gameId: gameId }
      : undefined;
  return fromPage;
}
