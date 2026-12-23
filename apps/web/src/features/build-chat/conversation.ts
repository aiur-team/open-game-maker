import { create } from 'zustand';
import type { ConversationTarget } from '../worker-builds/review-conversation-target';
import type { TaskTab } from '../worker-builds/TicketReviewLayout';
import { leaveWindow } from '../worker-builds/window-menu';

// A job's conversation opens as a modal over whatever screen the creator is on (M2, A2b): the menu's job bar and the
// game inbox both open the same conversation for that ticket. A task opens the same way, by its ticket.
type ConversationStore = {
  jobId?: string;
  task?: ConversationTarget;
  /** Who opened the task. The page outlives a sign-out, so the next account must not find it open. */
  taskOwner?: string;
  taskTab?: TaskTab;
  open(jobId: string): void;
  openTask(task: ConversationTarget, taskOwner: string | undefined, taskTab?: TaskTab): void;
  close(): void;
};

export const useConversation = create<ConversationStore>()((set) => ({
  open: (jobId) => set({ jobId, task: undefined }),
  openTask: (task, taskOwner, taskTab) => set({ task, taskOwner, taskTab, jobId: undefined }),
  close: () => set({ jobId: undefined, task: undefined }),
}));

export const conversationJobQueryKey = (jobId: string) => ['conversation-job', jobId] as const;

export function openConversation(jobId: string): void {
  leaveWindow();
  useConversation.getState().open(jobId);
}

export function openTask(task: ConversationTarget, owner: string | undefined, tab?: TaskTab): void {
  leaveWindow();
  useConversation.getState().openTask(task, owner, tab);
}

export function closeConversation(): void {
  useConversation.getState().close();
}
