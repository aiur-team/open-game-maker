import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../lib/api/client';
import type { ConversationTarget } from './review-conversation-target';
import { useAnswer, useTaskRead } from './useTaskReads';
import { useTicketDictationTarget } from './useTicketDictationTarget';
import { useTicketHistory, type TicketConversationPage } from './useTicketHistory';
import { useTicketSend } from './useTicketSend';

const conversationPath = (target: ConversationTarget | undefined) =>
  !target
    ? ''
    : 'source' in target
      ? `/core/tickets/${encodeURIComponent(target.ticket)}/conversation${target.daemon === 'pc' ? '?daemon=pc' : ''}`
      : `/games/${encodeURIComponent(target.gameId)}/tickets/${encodeURIComponent(target.ticket)}/conversation`;

/** A task's own thread and the message bar that writes to it. Without a target nothing is read. */
export function useTicketConversationData(target: ConversationTarget | undefined, creatorId: string | undefined) {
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
  const { error } = useAnswer(conversation, read);
  const refusal = error instanceof ApiError ? error : undefined;
  const body = refusal?.body;
  // The work service is away, so the thread cannot be read, but the task's requests still can.
  const unavailable =
    refusal?.status === 503 &&
    body !== null &&
    typeof body === 'object' &&
    'error' in body &&
    body.error === 'ticket_conversation_unavailable';
  // A lost connection keeps what this visit already read, with any half-written note; a refusal does not.
  const chat = refusal && !unavailable ? undefined : conversation.data;
  const history = useTicketHistory(path, chat);
  const { sending, sendError, resend, upload, post } = useTicketSend(path, async () => {
    await queryClient.cancelQueries({ queryKey });
    return () => conversation.refetch();
  });
  const composer =
    !target || (error && !chat)
      ? undefined
      : {
          dictationTarget,
          placeholder: 'Message the agent',
          jobId: target.ticket,
          voiceTarget: dictationTarget,
          assetGame: 'source' in target ? undefined : { id: target.gameId, name: target.gameId },
          taggedMessageLimit: 10_000,
          inlineTextAttachments: true,
          postText: post,
          uploadAttachment: upload,
          attachmentsEnabled: !core,
        };
  return {
    loading: conversation.isPending && !error,
    failed: error !== null,
    chat,
    history,
    messages: chat ? history.messages : [],
    canReadReviews: Boolean(target && !core && creatorId && (chat || unavailable)),
    composer,
    refetch: () => void conversation.refetch(),
    sending,
    sendError: sendError && !error,
    resend,
  };
}
export type TicketConversationData = ReturnType<typeof useTicketConversationData>;
