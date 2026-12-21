import { Fragment, useEffect, useId, useRef, useState } from 'react';
import type { AiurComposer as ComposerElement, ComposerAttachment } from '@aiur/conversation';
import type { VoiceTarget } from '@ogm/contracts';

import type { ChatAttachment } from '@ogm/contracts';

import { ApiError } from '../../lib/api/client';
import { apiMediaProps } from '../../lib/api/origin';
import { GlassButton, GlassChatMessage, GlassChatStep } from '../../components/glass';
import { ChatHead } from './ChatHead';
import { preflightFailureLine, refusalLine, resultLine, useChatWork, workingLine } from './chat-work';
import { OWNER_ONLY_CHAT } from './game-conversation-flag';
import { Conversation } from './Conversation';
import { restoreComposerDraft } from './composer-attachments';
import {
  awaitingWork,
  refusedGameConversationMessage,
  useGameConversation,
  type ShownAttachment,
} from './useGameConversation';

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
  const sendingDraft = useRef<{
    element: ComposerElement;
    text: string;
    attachments: ComposerAttachment[];
    refused?: boolean;
  }>(undefined);
  const [ownerOnly, setOwnerOnly] = useState(false);
  const { turns, loading, historyError, accessDenied, reload, send, upload } = useGameConversation({
    gameId,
    branchId,
    viewerId,
    active,
  });
  // Local previews of the images being sent, by upload id, until the stored message brings its own.
  const previews = useRef(new Map<string, string>());
  const work = useChatWork(turns, viewerId);
  const working = workingLine(turns, work);
  const lastReply = turns.reduce((latest, { repliedAt }) => (repliedAt && repliedAt > latest ? repliedAt : latest), '');
  useEffect(() => {
    if (lastReply) onReply?.(lastReply);
  }, [lastReply, onReply]);

  const uploaded = useRef(new Map<string, ChatAttachment>()).current;
  const uploadImage = async (_: string, file: File, type: string): Promise<ChatAttachment> => {
    if (!type.startsWith('image/')) throw new Error('Only images can be attached here');
    const attachment = await upload(file, type);
    uploaded.set(attachment.id, attachment);
    previews.current.set(attachment.id, URL.createObjectURL(file));
    return attachment;
  };

  const sendMessage = async (text: string, requestId: string, attachmentIds: readonly string[] = []) => {
    if (!text.trim() && !attachmentIds.length) return;
    onSent?.();
    const shown = attachmentIds.map((id) => ({ ...uploaded.get(id)!, url: previews.current.get(id) ?? '' }));
    // Delivery errors leave an idempotent retry row. Refused messages return to the draft.
    await send(text, requestId, shown).catch((error: unknown) => {
      // Only the game's owner gets agent replies (#3488); everyone else keeps the server's refusal.
      if (error instanceof ApiError && (error.body as { error?: unknown } | null)?.error === 'conversation_owner_only')
        setOwnerOnly(true);
      if (refusedGameConversationMessage(error)) throw error;
    });
  };

  const postDraft = async (_: string, text: string, attachmentIds?: string[]) => {
    const draft = sendingDraft.current;
    const original = draft?.text;
    // send inserts the user's turn synchronously, then waits for the agent reply.
    const delivery = sendMessage(original?.trim() === text ? original : text, crypto.randomUUID(), attachmentIds);
    draft?.element.clear();
    try {
      await delivery;
    } catch (error) {
      if (draft) draft.refused = true;
      throw error;
    }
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
          uploadAttachment: uploadImage,
          postText: postDraft,
          onSendingChange: (sending) => {
            if (sending) {
              const element = draftRef.current;
              if (element) sendingDraft.current = { element, text: element.value, attachments: element.attachments };
              return;
            }
            const draft = sendingDraft.current;
            sendingDraft.current = undefined;
            if (draft?.refused && draft.element === draftRef.current)
              restoreComposerDraft(draft.element, draft.text, draft.attachments);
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
        {turns.map((turn) => {
          const title = turn.proposal?.plan.title ?? '';
          const job = turn.jobId ? work.get(turn.jobId) : null;
          const result = resultLine(job, title);
          // An admitted request may still fail its start checks. Wait for dispatch before promising work.
          const starting = turn.jobId && (!job || job.state === 'queued' || job.state === 'admitted');
          const unsettled = awaitingWork(turn);
          const retryStart = unsettled && !turn.starting;
          const showReply = turn.reply && !turn.admissionError && !unsettled && !starting && !preflightFailureLine(job);
          return (
            <Fragment key={turn.requestId}>
              <GlassChatMessage tone="self" className="build-chat-row text creator">
                {turn.message.trim() && <p>{turn.message}</p>}
                {turn.attachments.length > 0 && <Thumbnails attachments={turn.attachments} />}
              </GlassChatMessage>
              {(turn.delivery === 'failed' || retryStart) && (
                <GlassChatMessage tone="agent" role="alert">
                  {retryStart ? "I couldn't confirm that change started." : 'No reply yet.'}{' '}
                  <GlassButton size="sm" onClick={() => void send(turn.message, turn.requestId).catch(() => {})}>
                    Retry message
                  </GlassButton>
                </GlassChatMessage>
              )}
              {showReply && (
                <GlassChatMessage tone="agent" className="build-chat-row text agent">
                  <p>{turn.reply}</p>
                </GlassChatMessage>
              )}
              {turn.admissionError && (
                <GlassChatMessage tone="agent" className="build-chat-row text agent" role="alert">
                  <p>{refusalLine(turn.admissionError)}</p>
                </GlassChatMessage>
              )}
              {result && (
                <GlassChatMessage tone="agent" className="build-chat-row text agent">
                  <p>{result}</p>
                </GlassChatMessage>
              )}
            </Fragment>
          );
        })}
        {working && (
          <GlassChatStep
            state="working"
            live
            role="status"
            aria-label={working.title ? `${working.text} ${working.title}` : working.text}
            onOpen={working.jobId && onOpenJob ? () => onOpenJob(working.jobId!) : undefined}
          >
            {working.text}
          </GlassChatStep>
        )}
      </Conversation>
    </section>
  );
}

function Thumbnails({ attachments }: { attachments: readonly ShownAttachment[] }) {
  return (
    <ul className="build-chat-attachments build-chat-thumbnails">
      {attachments.map(({ id, name, url }) => (
        <li key={id}>{url ? <img {...apiMediaProps(url)} alt={name} loading="lazy" /> : <span>{name}</span>}</li>
      ))}
    </ul>
  );
}
