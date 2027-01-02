import { useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { MemberJob, VoiceTarget } from '@ogm/contracts';
import { editorAssetDraftKey, useChatStagings } from '../../features/build-chat/asset-draft';
import { Chat } from '../../features/build-chat/Chat';
import { GameConversation } from '../../features/build-chat/GameConversation';
import { privateGameConversationEnabled } from '../../features/build-chat/game-conversation-flag';
import { ChatTaskList } from '../../features/game-menu/ChatTaskList';
import { MessageDraft } from '../../features/build-chat/message-draft';
import type { StreamedChatMessage } from '../../features/build-chat/stream';
import { usePanelNavigation } from '../../features/editor/panel-navigation';
import { TicketChatTabs } from '../../features/worker-builds/TicketChatHeader';
import type { TaskTab } from '../../features/worker-builds/TicketReviewLayout';
import { useSession } from '../../lib/api/session';
import { TaskChat } from './TaskChat';

export function EditConversation({
  gameId,
  branchId,
  title,
  job,
  ticketJob,
  admittedJobId,
  completedJobId,
  checkingJobs = false,
  jobsError = false,
  retryJobs,
  onAdmitted,
  reading,
  placeholder,
  suspendEditorPortals = false,
  onMessages,
  onReply,
  onSent,
  onHistory,
  historyWhileClosed = false,
  tasks = [],
  onTasks,
}: {
  gameId: string;
  branchId: string;
  title: string;
  job?: MemberJob;
  ticketJob?: MemberJob;
  admittedJobId?: string;
  completedJobId?: string;
  checkingJobs?: boolean;
  jobsError?: boolean | 'sign_in';
  retryJobs?(): void;
  onAdmitted(id: string): void;
  reading: 'inline' | 'stacked';
  /** The private conversation's message field; the job chat words its own. */
  placeholder?: string;
  suspendEditorPortals?: boolean;
  onMessages?(jobId: string, messages: StreamedChatMessage[]): void;
  onReply?(at: string): void;
  onSent?(): void;
  /** The private conversation already holds the creator's turns. */
  onHistory?(): void;
  /** Load the private conversation while the drawer is closed (the coming-soon page decides bar or bubble from it). */
  historyWhileClosed?: boolean;
  /** The tasks opened from the private conversation, each from the chat before it. The last one's chat shows. */
  tasks?: readonly string[];
  onTasks?: Dispatch<SetStateAction<readonly string[]>>;
}) {
  const { data: session } = useSession();
  const { chatOpen, chatVisible = chatOpen, chat: toggleChat } = usePanelNavigation();
  const privateConversation = privateGameConversationEnabled();
  // Something attached goes to the game's own chat, so a task open over it folds away.
  const attached = useChatStagings(editorAssetDraftKey(gameId, branchId));
  const attachedBefore = useRef(attached);
  const [tab, setTab] = useState<TaskTab>('chat');
  useEffect(() => {
    if (privateConversation && attached > attachedBefore.current) {
      onTasks?.(() => []);
      setTab('chat');
    }
    attachedBefore.current = attached;
  }, [privateConversation, attached, onTasks]);
  // Folded, the chat is its message bar. It opens again with the messages.
  useLayoutEffect(() => {
    if (!chatOpen) setTab('chat');
  }, [chatOpen]);
  const [sessionId, setSessionId] = useState(() => crypto.randomUUID());
  const lastCompleted = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (completedJobId && lastCompleted.current !== completedJobId) {
      lastCompleted.current = completedJobId;
      setSessionId(crypto.randomUUID());
    }
  }, [completedJobId]);
  // Dictation only transcribes; the game-scoped token authorizes the microphone before a job exists.
  const dictationTarget = useMemo<VoiceTarget | undefined>(
    () =>
      session?.user?.id && gameId
        ? {
            kind: 'edit',
            game_id: gameId,
            creator_id: session.user.id,
            session_id: sessionId,
            ...(!privateConversation && (job?.id || admittedJobId) ? { job_id: job?.id ?? admittedJobId } : {}),
          }
        : undefined,
    [session?.user?.id, gameId, sessionId, job?.id, admittedJobId, privateConversation],
  );
  if (privateConversation) {
    const viewerId = session?.user?.id;
    const taskId = tasks.at(-1);
    const openTask = (id: string) => {
      onTasks?.((open) => [...open, id]);
      /* From the menu's list, with the chat folded. */
      if (!chatOpen) toggleChat();
    };
    return (
      viewerId && (
        <>
          {/* It stays mounted behind a task, with its draft and attachments. */}
          <div style={{ display: taskId ? 'none' : 'contents' }}>
            <GameConversation
              key={JSON.stringify([viewerId, gameId, branchId])}
              gameId={gameId}
              branchId={branchId}
              viewerId={viewerId}
              title={title}
              active={(chatVisible || historyWhileClosed) && !suspendEditorPortals}
              composerVisible={chatVisible && !suspendEditorPortals && !taskId && tab === 'chat'}
              composerReading={reading}
              placeholder={placeholder}
              dictationTarget={dictationTarget}
              onOpenJob={openTask}
              handsToMenu
              onReply={onReply}
              onSent={onSent}
              onHistory={onHistory}
              views={(chat, thread) => (
                <>
                  {chatOpen && <TicketChatTabs tab={tab} onTab={setTab} names={['Chat', 'Tasks']} />}
                  {tab === 'ticket' && (
                    <ChatTaskList gameId={gameId} viewerId={viewerId} {...thread} onOpenJob={openTask} />
                  )}
                  <div style={{ display: tab === 'chat' ? 'contents' : 'none' }}>{chat}</div>
                </>
              )}
            />
          </div>
          {taskId && (
            <TaskChat
              key={taskId}
              jobId={taskId}
              viewerId={viewerId}
              reading={reading}
              suspendLimitSheet={suspendEditorPortals}
              onOpenTask={openTask}
              onBack={() => onTasks?.((open) => open.filter((id) => id !== taskId))}
              onFold={() => onTasks?.([])}
            />
          )}
        </>
      )
    );
  }
  return (
    /* A message that did not go stays in the box through a reload. Without an account there is nobody to keep it for. */
    <MessageDraft value={session?.user?.id && JSON.stringify([session.user.id, gameId, branchId])}>
      <Chat
        key={`${gameId}:${branchId}`}
        draft={{ gameId, branchId, title }}
        job={job}
        ticketJob={ticketJob}
        awaitingAdmittedJob={Boolean((admittedJobId && !job) || checkingJobs || jobsError)}
        jobReadError={jobsError}
        onRetryJobRead={retryJobs}
        heading={false}
        ticketHeaderVisible={chatOpen}
        suspendLimitSheet={suspendEditorPortals}
        onBack={() => {}}
        onAdmitted={onAdmitted}
        /* A send attempt counts as the creator's send, admitted or refused; the stream's copy may come later. */
        onAttempt={onSent}
        onMessages={onMessages}
        showEditEstimate
        composerReading={reading}
        dictationTarget={dictationTarget}
        conversationVoiceTarget={dictationTarget}
      />
    </MessageDraft>
  );
}
