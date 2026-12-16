import type { MemberJob } from '@ogm/contracts/browser';
import type { EditDraft } from '../build-chat/dock';
import { isTerminal } from '../build-chat/jobs';

export function taskChatJob(
  jobs: readonly MemberJob[],
  conversationId?: string,
  dockId?: string,
  draft?: EditDraft,
  other?: MemberJob,
) {
  const id = conversationId ?? dockId;
  if (id) return jobs.find((item) => item.id === id) ?? (conversationId && other?.id === id ? other : undefined);
  return draft
    ? jobs.find((item) => item.gameId === draft.gameId && item.branchId === draft.branchId && !isTerminal(item.state))
    : undefined;
}
