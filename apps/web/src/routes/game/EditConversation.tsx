import { useEffect, useMemo, useRef, useState } from 'react';
import type { MemberJob, VoiceTarget } from '@ogm/contracts';
import { Chat } from '../../features/build-chat/Chat';
import { GameConversation } from '../../features/build-chat/GameConversation';
import { useDock } from '../../features/build-chat/dock';
import { privateGameConversationEnabled } from '../../features/build-chat/game-conversation-flag';
import type { StreamedChatMessage } from '../../features/build-chat/stream';
import { usePanelNavigation } from '../../features/editor/panel-navigation';
import { useSession } from '../../lib/api/session';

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
  suspendEditorPortals = false,
  onMessages,
  onReply,
  onSent,
}: {
  gameId: string;
  branchId: string;
  title: string;
  job?: MemberJob;
  ticketJob?: MemberJob;
  admittedJobId?: string;
  completedJobId?: string;
  checkingJobs?: boolean;
  jobsError?: boolean;
  retryJobs?(): void;
  onAdmitted(id: string): void;
  reading: 'inline' | 'stacked';
  suspendEditorPortals?: boolean;
  onMessages?(jobId: string, messages: StreamedChatMessage[]): void;
  onReply?(at: string): void;
  onSent?(): void;
}) {
  const { data: session } = useSession();
  const { chatOpen } = usePanelNavigation();
  const privateConversation = privateGameConversationEnabled();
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
    return (
      viewerId && (
        <GameConversation
          key={JSON.stringify([viewerId, gameId, branchId])}
          gameId={gameId}
          branchId={branchId}
          viewerId={viewerId}
          title={title}
          active={chatOpen && !suspendEditorPortals}
          composerReading={reading}
          dictationTarget={dictationTarget}
          onOpenJob={(id) => useDock.getState().openChat(id, [])}
          onReply={onReply}
          onSent={onSent}
        />
      )
    );
  }
  return (
    // Kevin (#2954 r3): the in-game chat has no model-settings (sun) orb in its header.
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
      onAdmitted={(id) => {
        onAdmitted(id);
        /* An admitted job means the creator just sent; the stream's copy of the message may come later. */
        onSent?.();
      }}
      onMessages={onMessages}
      showEditEstimate
      composerReading={reading}
      dictationTarget={dictationTarget}
      conversationVoiceTarget={dictationTarget}
    />
  );
}
