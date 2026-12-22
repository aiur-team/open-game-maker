import { createContext, useContext, type ReactNode } from 'react';
import type { ConversationTarget } from './review-conversation-target';
import { ReviewLayoutContext, useReviewLayout, type TicketReviewLayout } from './TicketReviewLayout';
import type { TicketConversationData } from './useTicketConversationData';

export type TaskThreadData = {
  target: ConversationTarget;
  creatorId?: string;
  data: TicketConversationData;
  /** A review's own call is open over this chat, so its message bar takes dictation only. */
  inCall?: boolean;
  /** Another log may still replace this one, so a jump waits for the one that stays. */
  settling?: boolean;
};

const TaskThreadContext = createContext<TaskThreadData | undefined>(undefined);
export const useTaskThread = () => useContext(TaskThreadContext);
/** Another task is open over this window. Its message bar counts as hidden, which ends a call it holds. */
export const TaskCovered = createContext(false);

/** One task's requests, replies and thread, for whichever chat shows them. */
export function TaskScope({
  layout,
  thread,
  children,
}: {
  layout: TicketReviewLayout;
  thread?: TaskThreadData;
  children: ReactNode;
}) {
  return (
    <ReviewLayoutContext.Provider value={layout}>
      <TaskThreadContext.Provider value={thread}>{children}</TaskThreadContext.Provider>
    </ReviewLayoutContext.Provider>
  );
}

/** What a chat log needs to follow the task's thread: older pages, jumps to a source and the reader's place. */
export function useTaskLog() {
  const layout = useReviewLayout();
  const thread = useTaskThread();
  if (!layout || !thread) return undefined;
  const { history, messages } = thread.data;
  const reading = layout.tab === 'chat';
  return {
    logClassName: 'build-chat-messages thread history-thread',
    firstKey: reading ? `${history.loadingOlder}:${messages[0]?.id}` : undefined,
    latestRequest: layout.latestRequest,
    jumpTarget: reading && !thread.settling && layout.jump ? layout.sourceId(layout.jump) : undefined,
    onJumpResolved: layout.clearJump,
    onNearTop: reading && history.hasOlder ? () => void history.loadOlder() : undefined,
  };
}
