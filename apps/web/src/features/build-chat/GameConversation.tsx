import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { AiurComposer as ComposerElement, ComposerAttachment } from '@aiur/conversation';
import type { VoiceTarget } from '@ogm/contracts';
import { useQueryClient } from '@tanstack/react-query';

import { apiMediaProps } from '../../lib/api/origin';
import { GlassButton, GlassChatMessage, GlassChatStep } from '../../components/glass';
import { decodeReply } from '../worker-builds/ticket-reply';
import { SentAssetTags } from './ComposerAssetTags';
import { QuotedReply } from '../worker-builds/TicketConversationMessages';
import { claimChatAssets, editorAssetDraftKey, sentAssets, withChatAssetIds } from './asset-draft';
import { ChatDid, TurnWork } from './ChatDid';
import { ChatHead } from './ChatHead';
import { ChatLimit } from './ChatLimit';
import { ChatShown } from './ChatShown';
import { sendsContext, takeDraft } from './context-draft';
import {
  preflightFailureLine,
  refusalLine,
  resultLine,
  settledConversationReply,
  startedTitle,
  useChatWork,
  waitingForWorker,
  workingLine,
  type WorkingLine,
} from './chat-work';
import { useTaskHandoff } from './handoff/useTaskHandoff';
import { startGameConversationVoice, type OpenGameVoice } from './game-conversation-voice';
import { OWNER_ONLY_CHAT } from './game-conversation-flag';
import { Conversation } from './Conversation';
import { restoreComposerDraft } from './composer-attachments';
import { attachmentType } from './attachments';
import { useChatConfirmation } from './useChatConfirmation';
import { firstSendRefused, refusedAssets } from './game-conversation-refusals';
import { awaitingWork, useGameConversation, type ShownAttachment } from './useGameConversation';
import type { Heard } from '../editor/point/trail';

type GameConversationProps = {
  gameId: string;
  branchId?: string;
  taskJobId?: string;
  viewerId: string;
  title: string;
  active?: boolean;
  composerVisible?: boolean;
  onBack?(): void;
  composerReading?: 'inline' | 'stacked';
  placeholder?: string;
  composerDraftRef?: RefObject<ComposerElement | null>;
  initialDraft?: string;
  dictationTarget?: VoiceTarget;
  onOpenJob?(jobId: string): void;
  /** The editor's chat: a request that becomes its own task goes into the menu instead of staying as a line. */
  handsToMenu?: boolean;
  onReply?(at: string): void;
  onSent?(): void;
  /** Called once the stored conversation holds a turn, so the creator has sent before. */
  onHistory?(): void;
  /** What stands around the messages and their bar, such as the switch to the chat's tasks. */
  views?(chat: ReactNode, thread: ChatThread): ReactNode;
  /** A finished task keeps the original build messages above its follow-up turns in the same log. */
  priorMessages?: ReactNode;
};
/** What a chat knows of the work it started. */
export type ChatThread = Pick<
  ReturnType<typeof useGameConversation>,
  'turns' | 'loading' | 'historyError' | 'reload'
> & {
  jobs: ReturnType<typeof useChatWork>;
};

export function GameConversation({
  gameId,
  branchId,
  taskJobId,
  viewerId,
  title,
  active = true,
  composerVisible = true,
  onBack,
  composerReading,
  placeholder = 'Message the agent',
  composerDraftRef,
  initialDraft,
  dictationTarget,
  onOpenJob,
  handsToMenu = false,
  onReply,
  onSent,
  onHistory,
  views = (chat) => chat,
  priorMessages,
}: GameConversationProps) {
  const conversationId = useId();
  const ownDraftRef = useRef<ComposerElement>(null);
  const draftRef = composerDraftRef ?? ownDraftRef;
  const sendingDraft = useRef<{
    element: ComposerElement;
    text: string;
    attachments: ComposerAttachment[];
  }>(undefined);
  const [isSending, setIsSending] = useState(false);
  const queries = useQueryClient();
  const confirmation = useChatConfirmation(viewerId, JSON.stringify([gameId, branchId, taskJobId]));
  const { confirming, withConfirmation } = confirmation;
  const thread = useGameConversation({ gameId, branchId, taskJobId, viewerId, active });
  const { turns, loading, historyError, accessDenied, ownerOnly, takesContext, reload, send, sendDraft, observe } =
    thread;
  const { changes } = thread;
  useClosedBox(draftRef, Boolean(ownerOnly && accessDenied));
  // A failed history read must not end a call in progress; only lost access does.
  const voiceEnabled = Boolean(dictationTarget && branchId && !loading && !accessDenied);
  const voiceTarget = useMemo<VoiceTarget | undefined>(
    () =>
      voiceEnabled && branchId
        ? {
            kind: 'game_conversation',
            game_id: gameId,
            branch_id: branchId,
            creator_id: viewerId,
            session_id: crypto.randomUUID(),
          }
        : undefined,
    [voiceEnabled, branchId, gameId, viewerId],
  );
  // A spoken or retried message shows even to somebody who had scrolled up; Conversation sees to typed ones.
  const [sends, setSends] = useState(0);
  const showLatest = () => setSends((count) => count + 1);
  /* What the creator attaches anywhere in the editor waits under this key. A task's chat and a player's take none. */
  const assetDraftKey = branchId && !taskJobId ? editorAssetDraftKey(gameId, branchId) : undefined;
  useEffect(() => claimChatAssets(viewerId), [viewerId]);
  /* What is open and selected there goes with the message, and its chips are where that is taken off. */
  const contextKey = takesContext ? assetDraftKey : undefined;
  useEffect(() => (contextKey === undefined ? undefined : sendsContext(contextKey)), [contextKey]);
  /* A spoken sentence takes what was pointed at while it was said (#4473). */
  const sendVoice = async (words: string, requestId: string, heard?: Heard) => {
    onSent?.();
    showLatest();
    const { assets, context, goes, putBack } = takeDraft(assetDraftKey, contextKey, heard);
    goes();
    try {
      await send(withChatAssetIds(words, assets), requestId, context);
    } catch (error) {
      // The message's row keeps them for a retry, and a refused message has no row.
      if (firstSendRefused(error) || refusedAssets(error)) putBack();
      throw error;
    }
  };
  const openGameVoice: OpenGameVoice = (sessionId, callbacks) =>
    startGameConversationVoice(sessionId, { send: sendVoice, observe, spoken: changes.spoken }, callbacks, queries);
  const work = useChatWork(turns, viewerId);
  const isRead = !loading && !historyError;
  const handed = useTaskHandoff({ on: handsToMenu, gameId, viewerId, turns, work, isRead, onOpenJob });
  const working = workingLine(turns, work);
  const hasTurns = turns.length > 0;
  useEffect(() => {
    if (hasTurns) onHistory?.();
  }, [hasTurns, onHistory]);
  const lastReply = turns.reduce((latest, { repliedAt }) => (repliedAt && repliedAt > latest ? repliedAt : latest), '');
  useEffect(() => {
    if (lastReply) onReply?.(lastReply);
  }, [lastReply, onReply]);

  const submitDraft = async (text: string, attachments: ComposerAttachment[], originalText: string) => {
    const files = attachments.map(({ file }) => {
      if (!(file instanceof File) || !attachmentType(file)?.startsWith('image/'))
        throw new Error('Only images can be attached here');
      return file;
    });
    const element = draftRef.current;
    if (!element || (!text.trim() && !files.length)) return;
    const requestId = crypto.randomUUID();
    const { context, picture, goes, putBack } = takeDraft(assetDraftKey, contextKey);
    /* As the game is at the press. The words do not wait for it in the box. */
    const view = picture?.();
    onSent?.();
    try {
      await withConfirmation(
        () => {
          element.clear();
          goes();
          return sendDraft(text, requestId, files, context, view);
        },
        () => {
          // The refused optimistic echo has gone away. Show the original draft while this send waits for confirmation.
          if (element === draftRef.current) restoreComposerDraft(element, originalText, attachments);
          putBack();
        },
      );
    } catch (error) {
      // A refused send leaves no retryable turn. Restore the draft once the composer unlocks.
      sendingDraft.current = { element, text: originalText, attachments };
      putBack();
      throw error;
    }
  };

  const content = (
    <Conversation
      composerVisible={taskJobId ? active : composerVisible}
      confirmation={confirmation}
      latestRequest={sends}
      composer={{
        jobId: conversationId,
        /* A task's chat is titled after the task. */
        assetGame: { id: gameId, name: taskJobId ? undefined : title },
        placeholder,
        reading: composerReading,
        initialDraft,
        dictationTarget,
        voiceTarget,
        openGameVoice,
        assetDraftKey,
        maxLength: 16_000,
        taggedMessageLimit: 16_000,
        draftRef,
        sendDisabled: accessDenied,
        submitDraft,
        onSendingChange: (sending) => {
          setIsSending(sending);
          if (sending) return;
          const draft = sendingDraft.current;
          sendingDraft.current = undefined;
          if (draft && draft.element === draftRef.current)
            restoreComposerDraft(draft.element, draft.text, draft.attachments);
        },
      }}
    >
      {priorMessages}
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
        // An admitted request may still fail its start checks. Wait for dispatch before promising work.
        const unsettled = awaitingWork(turn);
        const retryStart = unsettled && !turn.starting;
        const showReply = settledConversationReply(turn, job) && !turn.admissionError && !preflightFailureLine(job);
        return (
          <Fragment key={turn.requestId}>
            <CreatorTurn message={turn.message} attachments={turn.attachments} />
            {(turn.delivery === 'failed' || retryStart) && (
              <GlassChatMessage tone="agent" role="alert">
                {turn.limit ?? (retryStart ? "I couldn't confirm that change started." : 'Message not confirmed.')}{' '}
                <GlassButton
                  size="sm"
                  disabled={confirming}
                  onClick={() => {
                    showLatest();
                    void withConfirmation(() => send(turn.message, turn.requestId)).catch(() => {});
                  }}
                >
                  Retry message
                </GlassButton>
              </GlassChatMessage>
            )}
            {showReply && (
              <GlassChatMessage tone="agent" className="build-chat-row text agent" text={turn.reply ?? undefined} />
            )}
            {turn.reply && (
              <ChatDid turn={turn} settingsKey={assetDraftKey} changes={changes} start={withConfirmation} />
            )}
            {turn.reply && turn.show && (
              <ChatShown {...{ turn, changes }} settingsKey={assetDraftKey} isLatest={turn.repliedAt === lastReply} />
            )}
            {turn.admissionError && (
              <GlassChatMessage tone="agent" className="build-chat-row text agent" role="alert">
                <p>{refusalLine(turn.admissionError)}</p>
              </GlassChatMessage>
            )}
            {handed(turn) ?? null}
            <TurnWork
              started={handsToMenu ? undefined : startedTitle(turn, job)}
              result={resultLine(job, title) ?? (waitingForWorker(job) ? preflightFailureLine(job) : undefined)}
              isDone={job?.state === 'done'}
              onOpen={turn.jobId && onOpenJob ? () => onOpenJob(turn.jobId!) : undefined}
            />
          </Fragment>
        );
      })}
      {working && <WorkingStep line={working} onOpenJob={onOpenJob} />}
      {!taskJobId && active && composerVisible && (
        <ChatLimit
          gameId={gameId}
          turns={turns}
          isLoaded={!loading && !historyError}
          box={draftRef}
          isSending={isSending}
        />
      )}
    </Conversation>
  );
  // The task chat already supplies its own heading, tabs and section.
  if (taskJobId) return content;
  return (
    <section className="build-chat-chat" aria-label={`Private chat for ${title}`}>
      {onBack && <ChatHead title={title} gameId={gameId} onBack={onBack} />}
      {views(content, { turns, loading, historyError, reload, jobs: work })}
    </section>
  );
}

function WorkingStep({ line, onOpenJob }: { line: WorkingLine; onOpenJob?: GameConversationProps['onOpenJob'] }) {
  return (
    <GlassChatStep
      state="working"
      live
      role="status"
      aria-label={line.title ? `${line.text} ${line.title}` : line.text}
      onOpen={line.jobId && onOpenJob ? () => onOpenJob(line.jobId!) : undefined}
    >
      {line.text}
    </GlassChatStep>
  );
}

/** The whole chat is the owner's: nothing to type here. A box that just got a refused message back stays usable. */
function useClosedBox(draftRef: RefObject<ComposerElement | null>, closed: boolean) {
  useEffect(() => {
    const box = draftRef.current;
    if (!closed || !box) return;
    box.setAttribute('disabled', '');
    return () => box.removeAttribute('disabled');
  }, [closed, draftRef]);
}

function CreatorTurn({ message, attachments }: { message: string; attachments: readonly ShownAttachment[] }) {
  const reply = decodeReply(message);
  const { words, assets } = sentAssets(reply?.text ?? message);
  const bubble = (
    <GlassChatMessage tone="self" className="build-chat-row text creator" text={words}>
      {assets.length > 0 && <SentAssetTags assets={assets} />}
      {attachments.length > 0 && <Thumbnails attachments={attachments} />}
    </GlassChatMessage>
  );
  return reply ? <QuotedReply quote={reply.quote}>{bubble}</QuotedReply> : bubble;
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
