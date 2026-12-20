import { Fragment, useEffect, useId, useRef, useState } from 'react';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import type { VoiceTarget } from '@ogm/contracts';

import { queryClient } from '../../app/query';
import { ApiError } from '../../lib/api/client';
import { GlassButton, GlassChatMessage } from '../../components/glass';
import { ChatHead } from './ChatHead';
import { OWNER_ONLY_CHAT } from './game-conversation-flag';
import { Conversation } from './Conversation';
import { gameJobsQueryKey, myJobsQueryKey } from './jobs';
import { lostGameConversationAccess, useGameConversation, type GameConversationTurn } from './useGameConversation';

type GameConversationProps = {
  gameId: string;
  branchId?: string;
  viewerId: string;
  title: string;
  active?: boolean;
  onBack?(): void;
  composerReading?: 'inline' | 'stacked';
  initialDraft?: string;
  dictationTarget?: VoiceTarget;
  onOpenJob?(jobId: string): void;
  onReply?(at: string): void;
  onSent?(): void;
};

export function GameConversation({
  gameId,
  branchId,
  viewerId,
  title,
  active = true,
  onBack,
  composerReading,
  initialDraft,
  dictationTarget,
  onOpenJob,
  onReply,
  onSent,
}: GameConversationProps) {
  const conversationId = useId();
  const draftRef = useRef<ComposerElement>(null);
  const [ownerOnly, setOwnerOnly] = useState(false);
  const { turns, loading, historyError, accessDenied, reload, send, confirm } = useGameConversation({
    gameId,
    branchId,
    viewerId,
    active,
  });
  const lastReply = turns.reduce((latest, { repliedAt }) => (repliedAt && repliedAt > latest ? repliedAt : latest), '');
  useEffect(() => {
    if (lastReply) onReply?.(lastReply);
  }, [lastReply, onReply]);

  const sendMessage = async (text: string, requestId: string) => {
    if (!text.trim()) return;
    onSent?.();
    // Delivery errors leave a retry row. On access errors the composer keeps the unsent draft instead.
    await send(text, requestId).catch((error: unknown) => {
      // Only the game's owner gets agent replies (#3488); everyone else keeps the server's refusal.
      if (error instanceof ApiError && (error.body as { error?: unknown } | null)?.error === 'conversation_owner_only')
        setOwnerOnly(true);
      if (lostGameConversationAccess(error)) throw error;
    });
  };
  const confirmWork = async (turnId: string) => {
    await confirm(turnId);
    void queryClient.invalidateQueries({ queryKey: myJobsQueryKey });
    void queryClient.invalidateQueries({ queryKey: gameJobsQueryKey(gameId) });
  };

  return (
    <section className="build-chat-chat" aria-label={`Private chat for ${title}`}>
      {onBack && <ChatHead title={title} onBack={onBack} />}
      <Conversation
        composer={{
          jobId: conversationId,
          placeholder: 'Message the agent',
          reading: composerReading,
          initialDraft,
          dictationTarget,
          maxLength: 16_000,
          draftRef,
          sendDisabled: accessDenied,
          attachmentsEnabled: 'none',
          uploadAttachment: () => Promise.reject(new Error('Attachments are unavailable in this conversation')),
          postText: (_, text) => {
            // The composer trims its callback value but retains the exact draft until delivery finishes.
            const original = draftRef.current?.value;
            return sendMessage(original?.trim() === text ? original : text, crypto.randomUUID());
          },
        }}
      >
        {loading && (
          <p className="build-chat-row progress" role="status">
            Loading conversation…
          </p>
        )}
        {historyError && (
          <GlassChatMessage tone="system" role="alert">
            Conversation history could not load.{' '}
            <GlassButton size="sm" onClick={() => void reload()}>
              Retry history
            </GlassButton>
          </GlassChatMessage>
        )}
        {ownerOnly && (
          <GlassChatMessage tone="system" role="alert">
            {OWNER_ONLY_CHAT}
          </GlassChatMessage>
        )}
        {turns.map((turn) => (
          <Fragment key={turn.requestId}>
            <GlassChatMessage tone="self" className="build-chat-row text creator">
              <p>{turn.message}</p>
            </GlassChatMessage>
            {turn.delivery === 'sending' && (
              <p className="build-chat-row progress" role="status">
                Sending message…
              </p>
            )}
            {turn.delivery === 'failed' && (
              <GlassChatMessage tone="agent" role="alert">
                No reply yet.{' '}
                <GlassButton size="sm" onClick={() => void send(turn.message, turn.requestId).catch(() => {})}>
                  Retry message
                </GlassButton>
              </GlassChatMessage>
            )}
            {turn.reply && (
              <GlassChatMessage tone="agent" className="build-chat-row text agent">
                <p>{turn.reply}</p>
              </GlassChatMessage>
            )}
            {branchId === 'main' && turn.proposal && (
              <WorkDecision turn={turn} onConfirm={confirmWork} onOpenJob={onOpenJob} />
            )}
          </Fragment>
        ))}
      </Conversation>
    </section>
  );
}

function WorkDecision({
  turn,
  onConfirm,
  onOpenJob,
}: {
  turn: GameConversationTurn;
  onConfirm(turnId: string): Promise<void>;
  onOpenJob?(jobId: string): void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [confirmationError, setConfirmationError] = useState(false);
  const { id, jobId, proposal, admissionError } = turn;
  if (!proposal) return null;
  const title = proposal.plan.title;

  const confirm = async () => {
    setSubmitting(true);
    setConfirmationError(false);
    try {
      await onConfirm(id);
    } catch {
      setConfirmationError(true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <GlassChatMessage tone="agent" className="build-chat-row text agent">
      {jobId ? (
        onOpenJob ? (
          <GlassButton size="sm" aria-label={`Open queued work: ${title}`} onClick={() => onOpenJob(jobId)}>
            Queued · {title}
          </GlassButton>
        ) : (
          <p>Queued · {title}</p>
        )
      ) : (
        <>
          <p>{title}</p>
          {admissionError ? (
            <p role="alert">The change could not be queued.</p>
          ) : (
            confirmationError && <p role="alert">Queue status is unavailable. Try again.</p>
          )}
          <GlassButton size="sm" tone="info" disabled={submitting} onClick={() => void confirm()}>
            {submitting ? 'Queueing change…' : 'Queue change'}
          </GlassButton>
        </>
      )}
    </GlassChatMessage>
  );
}
