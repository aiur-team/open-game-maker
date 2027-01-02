import { useQueryClient } from '@tanstack/react-query';
import type { MemberJob } from '@ogm/contracts/browser';

import { GlassTaskLoading, GlassTaskMessage } from '../../components/glass';
import { useSession } from '../../lib/api/session';
import { useGames } from '../../routes/games/useGames';
import { useOpenWork, withOpenWork } from '../worker-builds/useOpenWork';
import { usePastTickets } from '../worker-builds/usePastTickets';
import { useWorkerReviews } from '../worker-builds/useWorkerReviews';
import { useWorkers } from '../worker-builds/useWorkers';
import { chatTasks, type ChatTurn } from './chatTasks';
import { reviewCards } from './model';
import { RequestWorkRows } from './RequestWorkRows';
import { taskFeedRows } from './taskFeedRows';
import { picturedTickets } from './taskScopes';
import { useTaskImages } from './useTaskImages';
import { TASK_LIST_KEYS } from './useTaskListData';
import { useTasks } from './useTasks';

/** The tasks in flight of the game a chat is about, in the task list's own rows: those the chat started come first. */
export function ChatTaskList({
  gameId,
  viewerId,
  turns,
  jobs,
  loading,
  historyError,
  reload,
  onOpenJob,
}: {
  gameId: string;
  viewerId: string;
  turns: readonly ChatTurn[];
  jobs: ReadonlyMap<string, MemberJob | null | undefined>;
  /** The chat's history is not read yet, so nobody can say which tasks are its own. */
  loading: boolean;
  historyError: boolean;
  reload(): unknown;
  onOpenJob(jobId: string): void;
}) {
  const client = useQueryClient();
  const sessionId = useSession().data?.session?.id;
  const game = [{ id: gameId }];
  const agents = useWorkers(game, undefined, viewerId);
  const openWork = useOpenWork(viewerId, sessionId, true);
  const past = usePastTickets(game, viewerId);
  const feed = useTasks(viewerId, sessionId);
  const { reviews } = useWorkerReviews(game, viewerId, feed.tasks);
  const covers = new Map(useGames('creator').data?.map(({ id, coverUrl }) => [id, coverUrl]));
  const context = { gameId };
  const workers = withOpenWork(agents.workers, openWork.work);
  const taskImages = useTaskImages(picturedTickets([], workers, 'game', context, false), viewerId, true);
  const { fromChat, rest } = chatTasks({ gameId, turns, jobs, workers, past: past.tickets });
  const rows = taskFeedRows(feed.tasks, reviews);
  const shared = {
    ...{ scope: 'game' as const, context, taskImages, gameCovers: covers, gameTitles: new Map(), creatorId: viewerId },
    cards: reviewCards(rows.reviews, [...rows.commands, ...rows.decisions], []),
  };
  /* Without the history nobody can say which tasks are this chat's. A later read that fails leaves the turns as they were. */
  const chatUnread = historyError && !turns.length;
  const unread = chatUnread || agents.unread || openWork.error || past.error;
  const empty = [fromChat, rest].every((tasks) => !tasks.workers.length && !tasks.past.length);
  const openJob = (ticket: string) => {
    const job = [...jobs.values()].find((item) => item && String(item.aiurIssueNumber ?? item.id) === ticket);
    if (job) onOpenJob(job.id);
    return Boolean(job);
  };
  if (loading || (empty && (agents.loading || past.loading || openWork.loading)))
    return (
      <div className="tab-list task-screen">
        <GlassTaskLoading label="Loading tasks…" />
      </div>
    );
  return (
    <div className="tab-list task-screen chat-task-list">
      {unread && (
        <GlassTaskMessage
          alert
          title="Could not load every task"
          detail="Check your connection and try again."
          onRetry={() => {
            if (chatUnread) void reload();
            for (const key of TASK_LIST_KEYS) void client.invalidateQueries({ queryKey: [key] });
          }}
        />
      )}
      {empty && !unread && (
        <GlassTaskMessage title="No tasks in this game" detail="Tasks started from this chat will appear here." />
      )}
      <RequestWorkRows
        {...shared}
        label="From this chat"
        workers={fromChat.workers}
        pastTasks={fromChat.past}
        openTask={openJob}
      />
      <RequestWorkRows {...shared} label="Rest of this game" workers={rest.workers} pastTasks={rest.past} />
    </div>
  );
}
