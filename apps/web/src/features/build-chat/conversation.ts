import { create } from 'zustand';
import type { ConversationTarget } from '../worker-builds/review-conversation-target';
import type { TaskTab } from '../worker-builds/TicketReviewLayout';

// A job's conversation opens as a modal over whatever screen the creator is on (M2, A2b): the menu's job bar and the
// game inbox both open the same conversation for that ticket. A task opens the same way, by its ticket.
type ConversationStore = {
  jobId?: string;
  task?: ConversationTarget;
  taskTab?: TaskTab;
  open(jobId: string): void;
  openTask(task: ConversationTarget, taskTab?: TaskTab): void;
  close(): void;
};

export const useConversation = create<ConversationStore>()((set) => ({
  open: (jobId) => set({ jobId, task: undefined }),
  openTask: (task, taskTab) => set({ task, taskTab, jobId: undefined }),
  close: () => set({ jobId: undefined, task: undefined }),
}));

export const conversationJobQueryKey = (jobId: string) => ['conversation-job', jobId] as const;

export function openConversation(jobId: string): void {
  useConversation.getState().open(jobId);
}

export function openTask(task: ConversationTarget, tab?: TaskTab): void {
  useConversation.getState().openTask(task, tab);
}

export function closeConversation(): void {
  useConversation.getState().close();
}
