import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import type { VoiceTarget } from '@ogm/contracts';
import { api, ApiError } from '../../lib/api/client';
import type { TicketDetailView } from './TicketDetail';
import { useTicketHistory, type TicketConversationPage } from './useTicketHistory';
import { useTicketSend } from './useTicketSend';
import { useTicketChatHeader } from './useTicketChatHeader';
import { blobUrl } from '../../lib/blob-url';
import type { ConversationTarget } from './review-conversation-target';

export function useTicketConversationData(
  ticket: ConversationTarget,
  creatorId: string | undefined,
  tab: 'chat' | 'ticket' | 'reviews',
  showArtifacts: boolean,
  reviewVoice: unknown,
) {
  const queryClient = useQueryClient();
  const source = 'source' in ticket ? `core:${ticket.daemon ?? 'core'}` : ticket.gameId;
  const gameId = 'source' in ticket ? 'core' : ticket.gameId;
  const daemon = 'source' in ticket ? ticket.daemon : undefined;
  const dictationTarget = useTicketDictation(creatorId, gameId, ticket.ticket, daemon);
  const voiceTarget = reviewVoice == null ? dictationTarget : undefined;
  const path =
    'source' in ticket
      ? `/core/tickets/${encodeURIComponent(ticket.ticket)}/conversation${ticket.daemon === 'pc' ? '?daemon=pc' : ''}`
      : `/games/${encodeURIComponent(ticket.gameId)}/tickets/${encodeURIComponent(ticket.ticket)}/conversation`;
  const conversation = useQuery({
    queryKey: ['ticket-conversation', creatorId, source, ticket.ticket],
    queryFn: () => api<TicketConversationPage>(path),
    retry: false,
    refetchOnMount: 'always',
    refetchInterval: 15_000,
  });
  const [openedAt] = useState(() => Date.now());
  const header = useTicketChatHeader(ticket, creatorId, showArtifacts);
  const chatError = conversation.error instanceof ApiError ? conversation.error : undefined;
  const errorBody = chatError?.body;
  const chatUnavailable =
    chatError?.status === 503 &&
    errorBody !== null &&
    typeof errorBody === 'object' &&
    'error' in errorBody &&
    errorBody.error === 'ticket_conversation_unavailable';
  const canReviewWithoutChat = conversation.isFetchedAfterMount && chatUnavailable;
  const showConversationError =
    conversation.isFetchedAfterMount && conversation.isError && (tab === 'chat' || !canReviewWithoutChat);
  // A previous visit's cached content must wait for the current ticket scope check.
  // A failed poll keeps what this visit already loaded, with any half-written decision note; a refusal does not.
  const held = (chatUnavailable || !chatError) && conversation.dataUpdatedAt >= openedAt;
  const chat = conversation.isFetchedAfterMount && (conversation.isSuccess || held) ? conversation.data : undefined;
  const history = useTicketHistory(path, chat);
  const messages = chat ? history.messages : [];
  const latestImage = blobUrl(
    [...messages].reverse().find((message) => message.images?.length)?.images?.[0]?.id ?? header.image,
  );
  const canReadReviews = !('source' in ticket) && Boolean(creatorId) && (chat !== undefined || canReviewWithoutChat);
  const artifacts = useQuery({
    queryKey: ['activity-ticket-detail', creatorId, gameId, ticket.ticket],
    enabled: showArtifacts && tab === 'reviews' && canReadReviews && Boolean(creatorId),
    queryFn: () =>
      api<TicketDetailView>(
        `/games/${encodeURIComponent(gameId)}/tickets/${encodeURIComponent(ticket.ticket)}/detail?activity=1`,
      ),
    staleTime: 0,
    refetchInterval: (query) => (query.state.data?.running || query.state.data?.mediaPending ? 30_000 : 300_000),
    retry: false,
  });
  const { sending, sendError, resend, upload, post } = useTicketSend(path, async () => {
    await queryClient.cancelQueries({ queryKey: ['ticket-conversation', creatorId, source, ticket.ticket] });
    return () => conversation.refetch();
  });
  const composer = conversation.isError
    ? undefined
    : {
        dictationTarget,
        placeholder: 'Message the agent',
        jobId: ticket.ticket,
        voiceTarget,
        assetGame: 'source' in ticket ? undefined : { id: ticket.gameId, name: ticket.gameId },
        taggedMessageLimit: 10_000,
        inlineTextAttachments: true,
        postText: post,
        uploadAttachment: upload,
        attachmentsEnabled: !('source' in ticket),
      };
  return {
    header,
    latestImage,
    canReadReviews,
    artifacts,
    chat,
    history,
    messages,
    composer,
    conversation,
    sending,
    sendError,
    resend,
    showConversationError,
  };
}

function useTicketDictation(creatorId: string | undefined, gameId: string, ticket: string, daemon?: 'pc') {
  // Two-way voice with this ticket (#2275): the composer's voice switch talks about it and sends what is agreed.
  return useMemo<VoiceTarget | undefined>(
    () =>
      creatorId
        ? {
            kind: 'ticket',
            game_id: gameId,
            ticket,
            ...(daemon ? { daemon } : {}),
            creator_id: creatorId,
          }
        : undefined,
    [creatorId, daemon, gameId, ticket],
  );
}
