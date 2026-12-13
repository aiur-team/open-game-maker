import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { MemberJob, VoiceTarget } from '@ogm/contracts';
import { GlassOrb, GlassStatus } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { Chat } from '../../features/build-chat/Chat';
import type { StreamedChatMessage } from '../../features/build-chat/stream';
import { useSession } from '../../lib/api/session';
import { useFocusable } from '../../lib/input';

export type ConversationView = {
  open: boolean;
  docked: boolean;
  unread: boolean;
  threadId: string;
  onOpen(): void;
  onClose(): void;
};

export function EditConversation({
  gameId,
  branchId,
  title,
  job: listedJob,
  admittedJobId,
  completedJobId,
  onAdmitted,
  reading,
  onMessages,
  view,
}: {
  gameId: string;
  branchId: string;
  title: string;
  job?: MemberJob;
  admittedJobId?: string;
  completedJobId?: string;
  onAdmitted(id: string): void;
  reading: 'inline' | 'stacked';
  onMessages?(jobId: string, messages: StreamedChatMessage[]): void;
  view: ConversationView;
}) {
  const { data: session } = useSession();
  // The job list may still show a previous conversation while the newly admitted job loads.
  const job = admittedJobId && listedJob?.id !== admittedJobId ? undefined : listedJob;
  const { ref: minimiseRef, focusSelf: focusMinimise } = useFocusable({ focusable: view.open });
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
            ...(job?.id || admittedJobId ? { job_id: job?.id ?? admittedJobId } : {}),
          }
        : undefined,
    [session?.user?.id, gameId, sessionId, job?.id, admittedJobId],
  );
  return (
    <Chat
      key={`${gameId}:${branchId}`}
      draft={{ gameId, branchId, title }}
      jobId={admittedJobId}
      job={job}
      heading={false}
      onBack={() => {}}
      onAdmitted={onAdmitted}
      onMessages={onMessages}
      composerReading={reading}
      dictationTarget={dictationTarget}
      conversationVoiceTarget={dictationTarget}
      editor={{
        ...view,
        header: (
          <header className="edit-chat-header">
            <div className="edit-chat-heading">
              <h3>{job?.plan.title ?? title}</h3>
              {job && (
                <div className="edit-chat-job">
                  <GlassStatus tone={job.state === 'paused_budget' || job.state === 'queued' ? 'wait' : 'work'}>
                    {job.state === 'paused_budget' ? 'Paused' : job.state === 'queued' ? 'Queued' : 'Working'}
                  </GlassStatus>
                  <span className="edit-chat-game-title">{title}</span>
                </div>
              )}
            </div>
            {!view.docked && <ActivityLink />}
            <GlassOrb
              ref={minimiseRef}
              size="sm"
              aria-label="Minimise"
              aria-expanded
              aria-controls={view.threadId}
              data-edit-chat-toggle=""
              onClick={view.onClose}
              onFocus={() => focusMinimise()}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.stopPropagation();
              }}
            >
              <svg
                viewBox="0 0 24 24"
                width={18}
                height={18}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="M6 9l6 6 6-6" />
              </svg>
            </GlassOrb>
          </header>
        ),
      }}
    />
  );
}

function ActivityLink() {
  const { ref, focusSelf } = useFocusable();
  return (
    <Link
      ref={ref}
      className="ogm-glass-orb ogm-tone-glass ogm-size-sm edit-chat-activity"
      to="/all/activity"
      aria-label="All conversations"
      onFocus={() => focusSelf()}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.stopPropagation();
      }}
    >
      <Icon name="activity" />
    </Link>
  );
}
