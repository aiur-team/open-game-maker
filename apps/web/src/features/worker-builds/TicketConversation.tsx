import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { ChatAttachment } from '@ogm/contracts/browser';
import type { VoiceTarget } from '@ogm/contracts';
import { api, ApiError } from '../../lib/api/client';
import { Conversation } from '../build-chat/Conversation';
import { inlineTextAttachment } from '../build-chat/attachments';
import { ConversationReviews } from './ConversationReviews';
import { TicketMedia, type TicketDetailView } from './TicketDetail';
import { GlowBackdrop } from '../commands-inbox/GlowBackdrop';
import { TicketChatHeader, TicketChatTabs } from './TicketChatHeader';
import { TicketWorkflow } from './TicketWorkflow';
import { TicketMessages } from './TicketMessages';
import { useTicketHistory, type TicketConversationPage } from './useTicketHistory';
import { useTicketChatHeader } from './useTicketChatHeader';
import { blobUrl } from '../../lib/blob-url';
import '../build-chat/conversation-modal.css';
import './review-sheet.css';
import { GlassButton, GlassDialog, GlassStatus } from '../../components/glass';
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
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState(false);
  const [tab, setTab] = useState<'chat' | 'ticket' | 'reviews'>(initialTab);
  const queryClient = useQueryClient();
  // Pasted text never uploads; the composer hands back its id and the words go into the message.
  const pasted = useRef(new Map<string, string>());
  const retry = useRef<{ key: string; id: string }>(undefined);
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
    refetchInterval: 15_000, // a working agent's lines arrive without a reload (#3518)
  });
  const header = useTicketChatHeader(ticket, creatorId, showArtifacts);
  const chatError = conversation.error instanceof ApiError ? conversation.error : undefined;
  const errorBody = chatError?.body;
  const chatUnavailable =
    chatError?.status === 503 &&
    errorBody !== null &&
    typeof errorBody === 'object' &&
    'error' in errorBody &&
    errorBody.error === 'ticket_conversation_unavailable';
  const canReviewWithoutChat = conversation.isFetchedAfterMount && tab !== 'chat' && chatUnavailable;
  const showConversationError = conversation.isFetchedAfterMount && conversation.isError && !canReviewWithoutChat;
  // A previous visit's cached content must wait for the current ticket scope check.
  const chat = conversation.isFetchedAfterMount && conversation.isSuccess ? conversation.data : undefined;
  const history = useTicketHistory(path, chat);
  const latestImage = blobUrl(
    [...(chat ? history.messages : [])].reverse().find((message) => message.images?.length)?.images?.[0]?.id,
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
  async function deliver(message: { text: string; id: string; attachments?: string[] }) {
    await queryClient.cancelQueries({ queryKey: ['ticket-conversation', creatorId, source, ticket.ticket] });
    try {
      await api(path, { method: 'POST', reauthenticate: true, json: message });
    } finally {
      await conversation.refetch();
    }
  }
  async function resend(message: { text: string; id: string }) {
    if (sending) return;
    setSending(true);
    setSendError(false);
    try {
      await deliver(message);
    } catch {
      setSendError(true);
    } finally {
      setSending(false);
    }
  }
  const upload = async (_ticket: string, file: File, type: string): Promise<ChatAttachment> => {
    if (type.startsWith('image/'))
      return api<ChatAttachment>(`${path}/uploads`, {
        method: 'POST',
        reauthenticate: true,
        headers: { 'content-type': type, 'x-file-name': encodeURIComponent(file.name) },
        body: file,
      });
    const id = crypto.randomUUID();
    pasted.current.set(id, await inlineTextAttachment(file));
    return { id, kind: 'text', name: file.name, mime: 'text/plain', bytes: Math.max(1, file.size) } as ChatAttachment;
  };
  const post = async (_ticket: string, text: string, ids: string[] = []) => {
    const words = [text, ...ids.flatMap((id) => pasted.current.get(id) ?? [])].filter(Boolean).join('\n\n');
    const attachments = ids.filter((id) => !pasted.current.has(id));
    // A retry of the same message keeps its id, so a send whose reply was lost is not delivered twice.
    const key = JSON.stringify([words, attachments]);
    if (retry.current?.key !== key) retry.current = { key, id: crypto.randomUUID() };
    await deliver({ text: words, id: retry.current.id, ...(attachments.length ? { attachments } : {}) });
    retry.current = undefined;
  };
  return (
    <GlassDialog
      title={ticket.title}
      className="conversation-dialog ticket-conversation-dialog ticket-chat"
      backdropClassName="job-conversation-backdrop"
      onClose={onClose}
      renderHeading={(_heading, id) => (
        <>
          <GlowBackdrop presentation="canvas" />
          <TicketChatHeader
            title={ticket.title}
            titleId={id}
            percent={header.percent}
            image={latestImage}
            conversationUrl={'source' in ticket ? undefined : `/g/${encodeURIComponent(ticket.gameId)}?mode=edit`}
            issueUrl={header.issueUrl}
            onBack={onClose}
          />
          {reviewVoice}
          {!('source' in ticket) && <TicketChatTabs tab={tab === 'chat' ? 'chat' : 'ticket'} onTab={setTab} />}
          <Conversation
            firstKey={tab === 'chat' ? `${history.loadingOlder}:${history.messages[0]?.id}` : undefined}
            onNearTop={tab === 'chat' && history.hasOlder ? () => void history.loadOlder() : undefined}
            composerVisible={tab === 'chat'}
            composer={
              !conversation.isError
                ? {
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
                  }
                : undefined
            }
          >
            {tab !== 'ticket' && ticket.decisionChoice && (
              <GlassStatus tone="done">{ticket.decisionChoice}</GlassStatus>
            )}
            {tab === 'chat' && history.loadingOlder && <p role="status">Loading earlier messages…</p>}
            {tab === 'chat' && chat && <TicketMessages messages={history.messages} sending={sending} resend={resend} />}
            {tab !== 'ticket' && !conversation.isFetchedAfterMount && <p role="status">Loading conversation…</p>}
            {tab !== 'ticket' && showConversationError && <p role="alert">Could not load this conversation.</p>}
            {tab === 'chat' && chat?.workerUnavailable && <p role="alert">Worker updates are unavailable.</p>}
            {tab === 'chat' && chat && history.messages.length === 0 && <p>No messages yet.</p>}
            {tab === 'reviews' && (
              <GlassButton size="sm" onClick={() => setTab('ticket')}>
                Back to ticket
              </GlassButton>
            )}
            {canReadReviews && (
              <div style={{ display: tab === 'reviews' ? 'contents' : 'none' }}>
                <ConversationReviews
                  gameId={ticket.gameId}
                  ticket={ticket.ticket}
                  creatorId={creatorId}
                  onAnswered={() => {
                    setTab('chat');
                    void conversation.refetch();
                  }}
                  inline
                  visible={tab === 'reviews'}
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
          {tab === 'ticket' && !('source' in ticket) && (
            <TicketWorkflow
              gameId={ticket.gameId}
              ticket={ticket.ticket}
              creatorId={creatorId}
              activity={showArtifacts}
              title={ticket.title}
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
