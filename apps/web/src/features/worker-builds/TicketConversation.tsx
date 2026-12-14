import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ChatAttachment } from '@ogm/contracts/browser';
import type { VoiceTarget } from '@ogm/contracts';
import { api, ApiError } from '../../lib/api/client';
import { blobUrl } from '../../lib/blob-url';
import { Conversation } from '../build-chat/Conversation';
import { inlineTextAttachment } from '../build-chat/attachments';
import { buildChatTitle } from '../build-chat/edit';
import { createReplyReader } from '../voice-preferences/reply-reader';
import { ConversationReviews } from './ConversationReviews';
import { TicketMedia, type TicketDetailView } from './TicketDetail';
import '../build-chat/conversation-modal.css';
import './review-sheet.css';
import {
  GlassButton,
  GlassChatMessage,
  GlassChatStep,
  GlassDialog,
  GlassPinnedNav,
  GlassOrb,
  GlassSegmented,
} from '../../components/glass';
import { Icon } from '../../components/Icon';

export type ConversationTarget =
  { gameId: string; ticket: string; title: string } | { source: 'core'; daemon?: 'pc'; ticket: string; title: string };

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
  const [tab, setTab] = useState(initialTab);
  const queryClient = useQueryClient();
  // Pasted text never uploads; the composer hands back its id and the words go into the message.
  const pasted = useRef(new Map<string, string>());
  const retry = useRef<{ key: string; id: string }>(undefined);
  const replyReader = useRef<ReturnType<typeof createReplyReader> | undefined>(undefined);
  const knownReplies = useRef<Set<string> | undefined>(undefined);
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
    queryFn: () =>
      api<{
        messages: {
          text: string;
          actor?: 'creator';
          pending?: boolean;
          id?: string;
          narrationId?: string;
          images?: { name: string; id: string }[];
        }[];
        workerUnavailable: boolean;
        workerState?: string;
      }>(path),
    retry: false,
    refetchOnMount: 'always',
    refetchInterval: 15000,
  });
  const chatError = conversation.error instanceof ApiError ? conversation.error : undefined;
  const errorBody = chatError?.body;
  const chatUnavailable =
    chatError?.status === 503 &&
    errorBody !== null &&
    typeof errorBody === 'object' &&
    'error' in errorBody &&
    errorBody.error === 'ticket_conversation_unavailable';
  const canReviewWithoutChat = conversation.isFetchedAfterMount && tab === 'reviews' && chatUnavailable;
  const showConversationError = conversation.isFetchedAfterMount && conversation.isError && !canReviewWithoutChat;
  // A previous visit's cached content must wait for the current ticket scope check.
  const chat = conversation.isFetchedAfterMount && conversation.isSuccess ? conversation.data : undefined;
  const canReadReviews = !('source' in ticket) && (chat !== undefined || canReviewWithoutChat);
  const artifacts = useQuery({
    queryKey: ['activity-ticket-detail', creatorId, gameId, ticket.ticket],
    enabled: showArtifacts && tab === 'reviews' && canReadReviews && Boolean(creatorId),
    queryFn: () =>
      api<TicketDetailView>(
        `/games/${encodeURIComponent(gameId)}/tickets/${encodeURIComponent(ticket.ticket)}/detail?activity=1`,
      ),
    staleTime: 0,
    refetchInterval: (query) => (query.state.data?.running || query.state.data?.mediaPending ? 15_000 : 300_000),
    retry: false,
  });
  useEffect(() => {
    const reader = createReplyReader(0);
    replyReader.current = reader;
    knownReplies.current = undefined;
    return () => {
      reader.dispose();
      if (replyReader.current === reader) replyReader.current = undefined;
    };
  }, [creatorId, source, ticket.ticket]);
  useEffect(() => {
    if (conversation.isError || conversation.data?.workerUnavailable) {
      return;
    }
    if (!conversation.isFetchedAfterMount || !conversation.data) return;
    const identified = conversation.data.messages.filter((message) => message.narrationId);
    if (!knownReplies.current) {
      knownReplies.current = new Set(identified.map((message) => message.narrationId!));
      return;
    }
    for (const message of identified) {
      const id = message.narrationId!;
      if (knownReplies.current.has(id)) continue;
      knownReplies.current.add(id);
      replyReader.current?.push({
        id: `ticket:${source}:${ticket.ticket}:${id}`,
        actor: 'agent',
        kind: 'text',
        text: message.text,
        at: '1970-01-01T00:00:00.000Z',
      });
    }
  }, [conversation.data, conversation.isError, conversation.isFetchedAfterMount, source, ticket.ticket]);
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
      title={'source' in ticket ? ticket.title : buildChatTitle('main', ticket.title)}
      className="conversation-dialog ticket-conversation-dialog"
      backdropClassName="job-conversation-backdrop"
      onClose={onClose}
      renderHeading={(heading, id) => (
        <>
          <GlassOrb size="sm" className="worker-dialog-close" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </GlassOrb>
          <Conversation
            composer={
              tab === 'chat' && !conversation.isError
                ? {
                    dictationTarget,
                    readAloud: true,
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
            <TicketHeading
              id={id}
              heading={heading}
              reviewVoice={reviewVoice}
              hasReviews={!('source' in ticket)}
              tab={tab}
              onTabChange={setTab}
              working={chat?.workerState === 'running'}
            />
            {tab === 'chat' &&
              chat?.messages.map((message, index) => (
                <GlassChatMessage
                  key={message.id ?? index}
                  tone={message.actor === 'creator' ? 'self' : 'agent'}
                  className="build-chat-row text"
                >
                  {message.text}
                  {message.images?.map((image) => (
                    <img
                      key={image.id}
                      className="ticket-conversation-image"
                      src={blobUrl(image.id)}
                      alt={image.name}
                    />
                  ))}
                  {message.pending && (
                    <>
                      {' '}
                      (delivery unconfirmed){' '}
                      {message.id && (
                        <GlassButton
                          size="sm"
                          disabled={sending}
                          onClick={() => void resend({ text: message.text, id: message.id! })}
                        >
                          Retry
                        </GlassButton>
                      )}
                    </>
                  )}
                </GlassChatMessage>
              ))}
            {!conversation.isFetchedAfterMount && <p role="status">Loading conversation…</p>}
            {showConversationError && <p role="alert">Could not load this conversation.</p>}
            {tab === 'chat' && chat?.workerUnavailable && <p role="alert">Worker updates are unavailable.</p>}
            {tab === 'chat' && chat?.messages.length === 0 && <p>No messages yet.</p>}
            {canReadReviews && (
              <ConversationReviews
                gameId={ticket.gameId}
                ticket={ticket.ticket}
                creatorId={creatorId}
                onAnswered={() => {
                  setTab('chat');
                  void conversation.refetch();
                }}
                inline
                showEmpty={tab === 'reviews'}
              />
            )}
            {showArtifacts &&
              tab === 'reviews' &&
              canReadReviews &&
              artifacts.isFetchedAfterMount &&
              artifacts.isSuccess && <TicketMedia media={artifacts.data.media} />}
          </Conversation>
          {tab === 'chat' && !conversation.isError && sendError && (
            <p role="alert">Message delivery could not be confirmed. Try again.</p>
          )}
        </>
      )}
    />
  );
}

function TicketHeading({
  id,
  heading,
  reviewVoice,
  hasReviews,
  tab,
  onTabChange,
  working,
}: {
  id: string;
  heading: ReactNode;
  reviewVoice?: ReactNode;
  hasReviews: boolean;
  tab: 'chat' | 'reviews';
  onTabChange(tab: 'chat' | 'reviews'): void;
  working: boolean;
}) {
  return (
    <GlassPinnedNav className="conversation-dialog-head">
      <h2 id={id}>{heading}</h2>
      {reviewVoice}
      {hasReviews && (
        <GlassSegmented
          label="Conversation"
          value={tab}
          options={[
            { value: 'chat', label: 'Chat' },
            { value: 'reviews', label: 'Reviews' },
          ]}
          onValueChange={(value) => onTabChange(value === 'reviews' ? 'reviews' : 'chat')}
        />
      )}
      {working && (
        <GlassChatStep state="working" role="status">
          Working
        </GlassChatStep>
      )}
    </GlassPinnedNav>
  );
}
