import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api/client';
import type { ConversationTarget } from './review-conversation-target';
import { threadUnavailable, useAnswer, useTaskRead } from './useTaskReads';
import { useTicketDictationTarget } from './useTicketDictationTarget';
import { useTicketHistory, type TicketConversationPage } from './useTicketHistory';
import { useTicketSend } from './useTicketSend';
import { useTicketSignIn } from './useTicketSignIn';

export const conversationPath = (target: ConversationTarget | undefined) =>
  !target
    ? ''
    : 'source' in target
      ? `/core/tickets/${encodeURIComponent(target.ticket)}/conversation${target.daemon === 'pc' ? '?daemon=pc' : ''}`
      : `/games/${encodeURIComponent(target.gameId)}/tickets/${encodeURIComponent(target.ticket)}/conversation`;

/** A task's own thread and the message bar that writes to it. Without a target nothing is read. */
export function useTicketConversationData(
  target: ConversationTarget | undefined,
  creatorId: string | undefined,
  /** The chat is on screen, so it can ask for a sign-in it needs to open. */
  visible = true,
) {
  const queryClient = useQueryClient();
  const core = target && 'source' in target;
  const gameId = target && ('source' in target ? `core:${target.daemon ?? 'core'}` : target.gameId);
  const read = useTaskRead(target && { gameId: gameId!, ticket: target.ticket }, creatorId);
  const dictationTarget = useTicketDictationTarget(target, creatorId);
  const path = conversationPath(target);
  const queryKey = ['ticket-conversation', ...read.key];
  const conversation = useQuery({
    queryKey,
    queryFn: () => api<TicketConversationPage>(path),
    enabled: target !== undefined,
    gcTime: 0,
    retry: false,
    refetchInterval: 15_000,
  });
  const answer = useAnswer(conversation, read);
  const history = useTicketHistory(path, answer.data);
  // A refused earlier page hides the chat as a refused poll does, until the newest page is read again.
  const refusal = history.refusal && history.refusal.at >= conversation.dataUpdatedAt ? history.refusal : undefined;
  const chat = refusal ? undefined : answer.data;
  const error = answer.error ?? refusal?.error ?? null;
  const { confirmation, missing } = useTicketSignIn(creatorId, path, { read: chat !== undefined, error }, visible);
  const messages = chat ? history.messages : [];
  // Once the sign-in is confirmed the refused read runs again. That is loading, not a failure.
  const loading = conversation.isPending && (!error || (missing && confirmation.confirmed));
  const { sending, sendError, resend, upload, post } = useTicketSend(path, confirmation, async () => {
    await queryClient.cancelQueries({ queryKey });
    return () => conversation.refetch();
  });
  const composer =
    !target || (error && !chat && !missing)
      ? undefined
      : {
          dictationTarget,
          placeholder: 'Message the agent',
          jobId: target.ticket,
          voiceTarget: dictationTarget,
          assetGame: 'source' in target ? undefined : { id: target.gameId },
          taggedMessageLimit: 10_000,
          inlineTextAttachments: true,
          postText: post,
          uploadAttachment: upload,
          attachmentsEnabled: !core,
        };
  return {
    loading,
    // The sign-in step says what a refused read needs, and what was read stays.
    failed: error !== null && !loading && !(missing && (confirmation.confirming || messages.length > 0)),
    chat,
    /** The last read failed, so what is shown may have been taken back meanwhile. */
    lost: error !== null,
    /** When the newest page was last read. */
    readAt: conversation.dataUpdatedAt,
    history,
    messages,
    canReadReviews: Boolean(target && !core && creatorId && (chat || threadUnavailable(error))),
    confirmation,
    composer,
    refetch: () => void conversation.refetch(),
    sending,
    sendError: sendError && !error,
    resend,
  };
}
export type TicketConversationData = ReturnType<typeof useTicketConversationData> & {
  /** Set while earlier messages are missing: asks for them once more. Nothing does so by itself. */
  reloadOlder?: () => void;
};
