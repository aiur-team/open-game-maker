import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from '../../lib/api/session';
import { api } from '../../lib/api/client';
import type { MemberJob } from '@ogm/contracts/browser';
import { conversationJobQueryKey, useConversation } from '../build-chat/conversation';
import { taskChatJob } from './taskChatJob';
import { useDock } from '../build-chat/dock';
import type { useCoreReviewCommands, useCreatorCommands, useCreatorReviewCommands } from '../commands-inbox/commands';
import { missingReviewTargets, type WorkerBuild } from '../worker-builds/BuildTracker';
import { oneCardPerRound } from '../worker-builds/one-card-per-round';
import { commandSource, withoutGameCommands } from '../worker-builds/review-command';
import { useWorkerReviews, type WorkerReview } from '../worker-builds/useWorkerReviews';
import { useWorkers } from '../worker-builds/useWorkers';
import { type TaskContext, type TaskScope } from './taskScopes';
import { useTaskImages, type Ticket } from './useTaskImages';
import { useTaskScopeData } from './useTaskScopeData';

type Input = {
  gameId?: string;
  creatorId?: string;
  commandPrincipal?: string;
  editorGameId?: string;
  games: readonly { id: string }[];
  ownedGames: readonly { id: string }[];
  linked: boolean;
  jobs: readonly MemberJob[];
  reviews: readonly WorkerReview[];
  workers: WorkerBuild[];
  gameReview: ReturnType<typeof useCreatorReviewCommands>;
  coreReview: ReturnType<typeof useCoreReviewCommands>;
  decisions: ReturnType<typeof useCreatorCommands>;
  scopeReady: boolean;
  sessionGames: ReadonlySet<string>;
  error: boolean;
  incomplete: boolean;
};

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
    ...input.gameReview.commands.map((command) => command.game_id),
  ]);
  const context = selected && permitted.has(selected.gameId) ? selected : undefined;
  useEffect(() => setChosen(undefined), [input.gameId, input.creatorId]);
  useEffect(() => {
    if (chosen && !permitted.has(chosen.gameId)) setChosen(undefined);
  }, [chosen, [...permitted].sort().join('\0')]);
  const taskGames = [
    ...input.games,
    ...(input.editorGameId && !input.games.some((game) => game.id === input.editorGameId)
      ? [{ id: input.editorGameId }]
      : []),
  ];
  const needsOther = Boolean(
    input.gameId &&
    listOpen &&
    (activeScope === 'all' ||
      (context && context.gameId !== input.gameId) ||
      (input.editorGameId && !input.games.some((game) => game.id === input.editorGameId))),
  );
  const otherReviews = useWorkerReviews(needsOther ? taskGames : [], input.creatorId);
  const otherWorkers = useWorkers(needsOther ? input.ownedGames : [], undefined, input.creatorId);
  const canReadLedger = Boolean(input.commandPrincipal && !input.decisions.denied);
  const scope = useTaskScopeData(
    activeScope === 'chat'
      ? []
      : [...new Set(visibleTickets.map((ticket) => ticket.gameId).filter((gameId) => permitted.has(gameId)))],
    activeScope === 'chat' ? context : undefined,
    input.creatorId,
    listOpen,
    canReadLedger,
  );
  const reviews = needsOther && !otherReviews.loading ? otherReviews.reviews : input.reviews;
  const workers = needsOther && !otherWorkers.loading ? otherWorkers.workers : input.workers;
  const { carded, targets, decisions } = taskRows(input, reviews, workers);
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
      workers,
      reviews: carded.reviews,
      commands: carded.commands,
      targets,
      decisions,
      sessions: input.decisions.sessions,
      entryGameId: input.gameId,
      scopeContext: context,
      sections: scope.sections,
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
      error: input.error || scope.orderError || Boolean(needsOther && (otherReviews.error || otherWorkers.error)),
      incomplete: input.incomplete || Boolean(needsOther && (otherReviews.loading || otherWorkers.loading)),
      onRetry: () => {
        scope.retryOrders();
        for (const key of ['game-review-rounds', 'game-previews', 'game-workers', 'creator-commands'])
          void client.invalidateQueries({ queryKey: [key] });
      },
    },
  };
}

function taskRows(input: Input, reviews: readonly WorkerReview[], workers: WorkerBuild[]) {
  const allCore =
    input.gameReview.loading || input.gameReview.error
      ? []
      : withoutGameCommands(input.coreReview.commands, [
          ...input.gameReview.commands,
          ...(input.gameReview.decisionIds ?? []).map((decision_id) => ({ decision_id })),
        ]);
  const commands = [...input.gameReview.commands.filter(() => input.scopeReady), ...allCore];
  const visibleCommands = commands.filter(
    (command) =>
      'source' in command ||
      command.text_only !== true ||
      command.decision_id.startsWith('report:') ||
      !input.sessionGames.has(command.game_id),
  );
  const carded = oneCardPerRound(reviews, visibleCommands);
  const targets = [...missingReviewTargets(workers, reviews, commands), ...input.coreReview.targets];
  const decisions = input.decisions.commands.filter(
    (command) =>
      !commands.some(
        (review) => commandSource(review) === commandSource(command) && review.decision_id === command.decision_id,
      ),
  );
  return { carded, targets, decisions };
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
