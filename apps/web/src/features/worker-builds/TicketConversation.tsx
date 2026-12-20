import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState, type ReactNode } from 'react';
import type { VoiceTarget } from '@ogm/contracts';
import { api, ApiError } from '../../lib/api/client';
import { Conversation } from '../build-chat/Conversation';
import { ConversationReviews } from './ConversationReviews';
import { CoreMessages, Message } from './TicketConversationMessages';
import { TicketMedia, type TicketDetailView } from './TicketDetail';
import { TicketChatTabs } from './TicketChatHeader';
import { TicketWorkflow } from './TicketWorkflow';
import { TicketHeading, TicketWindowSide } from './TicketWindow';
import { useActivityDesktop } from './useActivityDesktop';
import { useTicketHistory, type TicketConversationPage } from './useTicketHistory';
import { useTicketSend } from './useTicketSend';
import { useTicketChatHeader } from './useTicketChatHeader';
import { blobUrl } from '../../lib/blob-url';
import '../build-chat/conversation-modal.css';
import './review-sheet.css';
import { GlassButton, GlassDialog } from '../../components/glass';
import type { ConversationTarget } from './review-conversation-target';
export type { ConversationTarget } from './review-conversation-target';

export function TicketConversation({
  ticket,
  creatorId,
  showArtifacts = false,
  initialTab = 'chat',
  reviewVoice,
  onClose,
}: {
  ticket: ConversationTarget;
  creatorId?: string;
  showArtifacts?: boolean;
  initialTab?: 'chat' | 'reviews';
  reviewVoice?: ReactNode;
  onClose(): void;
}) {
  const [openTab, setTab] = useState<'chat' | 'ticket' | 'reviews'>(initialTab);
  // The approved desktop window (#3384) has no Ticket tab: its side column shows the ticket beside the messages.
  const desktop = useActivityDesktop() && !('source' in ticket);
  const tab = desktop && openTab === 'ticket' ? 'chat' : openTab;
  const queryClient = useQueryClient();
  const source = 'source' in ticket ? `core:${ticket.daemon ?? 'core'}` : ticket.gameId;
  const gameId = 'source' in ticket ? 'core' : ticket.gameId;
  const daemon = 'source' in ticket ? ticket.daemon : undefined;
  // Two-way voice with this ticket (#2275): the composer's voice switch talks about it and sends what is agreed.
  const dictationTarget = useMemo<VoiceTarget | undefined>(
    () =>
      creatorId
        ? {
            kind: 'ticket',
            game_id: gameId,
            ticket: ticket.ticket,
            ...(daemon ? { daemon } : {}),
            creator_id: creatorId,
          }
        : undefined,
    [creatorId, daemon, gameId, ticket.ticket],
  );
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
  const canReadReviews = !('source' in ticket) && (chat !== undefined || canReviewWithoutChat);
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
  return (
    <GlassDialog
      title={ticket.title}
      className={`conversation-dialog ticket-conversation-dialog ticket-chat${desktop ? ' ogm-board tkm' : ''}`}
      backdropClassName={`job-conversation-backdrop${desktop ? ' wide history-desk tk-scrim' : ''}`}
      onClose={onClose}
      renderHeading={(_heading, id) => (
        <>
          {/* TicketChatHistory.dc.html line 39; the desktop board has no glows. */}
          <div className="ogm-board history-part">
            <div className="glows" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </div>
          </div>
          <TicketHeading
            ticket={ticket}
            titleId={id}
            creatorId={creatorId}
            header={header}
            image={latestImage}
            desktop={desktop}
            onClose={onClose}
          />
          {reviewVoice}
          {!desktop && !('source' in ticket) && (
            <TicketChatTabs tab={tab === 'chat' ? 'chat' : 'ticket'} onTab={setTab} />
          )}
          {/* One tree on both sizes, so a rotated tablet keeps its draft. */}
          <div className={desktop ? 'tkm-b' : 'ticket-window-flat'}>
            {desktop && !('source' in ticket) && (
              <TicketWindowSide gameId={ticket.gameId} ticket={ticket.ticket} creatorId={creatorId} header={header} />
            )}
            <div key="chat" className={desktop ? 'tkm-chat chat' : 'ticket-window-flat'}>
              <Conversation
                firstKey={tab === 'chat' ? `${history.loadingOlder}:${messages[0]?.id}` : undefined}
                onNearTop={tab === 'chat' && history.hasOlder ? () => void history.loadOlder() : undefined}
                composerVisible={tab === 'chat'}
                composer={composer}
                logClassName="build-chat-messages thread history-thread"
              >
                {tab === 'chat' && chat && 'source' in ticket && (
                  <CoreMessages
                    messages={messages}
                    ticket={ticket}
                    creatorId={creatorId}
                    sending={sending}
                    onRetry={(message) => void resend(message)}
                    onAnswered={() => void conversation.refetch()}
                  />
                )}
                {tab !== 'ticket' && !conversation.isFetchedAfterMount && <p role="status">Loading conversation…</p>}
                {tab !== 'ticket' && showConversationError && <p role="alert">Could not load this conversation.</p>}
                {tab === 'chat' && history.loadingOlder && <p role="status">Loading earlier messages…</p>}
                {tab === 'chat' && chat?.workerUnavailable && <p role="alert">Worker updates are unavailable.</p>}
                {tab === 'chat' && chat && messages.length === 0 && <p>No messages yet.</p>}
                {tab === 'reviews' && (
                  <GlassButton size="sm" onClick={() => setTab('ticket')}>
                    Back to ticket
                  </GlassButton>
                )}
                {canReadReviews && (
                  <div style={{ display: tab === 'ticket' ? 'none' : 'contents' }}>
                    <ConversationReviews
                      gameId={ticket.gameId}
                      ticket={ticket.ticket}
                      creatorId={creatorId}
                      recentAnswer={ticket.recentAnswer}
                      messages={tab === 'chat' ? messages : undefined}
                      renderMessage={(message) => (
                        <Message message={message} sending={sending} onRetry={(failed) => void resend(failed)} />
                      )}
                      onAnswered={() => {
                        setTab('chat');
                        void conversation.refetch();
                      }}
                      inline
                      visible={tab !== 'ticket'}
                      showEmpty={tab === 'reviews'}
                    />
                  </div>
                )}
                {showArtifacts &&
                  tab === 'reviews' &&
                  canReadReviews &&
                  artifacts.isFetchedAfterMount &&
                  artifacts.isSuccess && <TicketMedia media={artifacts.data.media} />}
              </Conversation>
            </div>
          </div>
          {tab === 'ticket' && !('source' in ticket) && (
            <TicketWorkflow
              gameId={ticket.gameId}
              ticket={ticket.ticket}
              creatorId={creatorId}
              activity={showArtifacts}
            />
          )}
          {tab === 'chat' && !conversation.isError && sendError && (
            <p role="alert">Message delivery could not be confirmed. Try again.</p>
          )}
        </>
      )}
    />
  );
}
