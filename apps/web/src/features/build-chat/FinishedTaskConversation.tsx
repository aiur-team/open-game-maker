import { useEffect, useRef } from 'react';
import type { AiurComposer } from '@aiur/conversation';
import type { MemberJob } from '@ogm/contracts';
import { GlassChatMessage } from '../../components/glass';
import { useSession } from '../../lib/api/session';
import { usePanelNavigation } from '../editor/panel-navigation';
import { TaskThread } from '../worker-builds/TaskThread';
import { useTaskThread } from '../worker-builds/TaskScope';
import { preflightFailureLine } from './chat-work';
import { Conversation } from './Conversation';
import { GameConversation } from './GameConversation';
import { privateGameConversationEnabled } from './game-conversation-flag';
import { openConversation } from './conversation';
import type { StreamedChatMessage } from './stream';
import { useChatVoiceTarget } from './useChatVoiceTarget';

/**
 * A completed task has no live worker, so its build chat takes no message. Keep the transcript and use the private answer
 * path, else the task's own thread, which reaches the worker again.
 */
export function FinishedTaskConversation({
  job,
  messages,
  visible,
  reading,
  restoreDraft,
}: {
  job: MemberJob;
  messages: StreamedChatMessage[];
  visible: boolean;
  reading: 'inline' | 'stacked';
  restoreDraft(element: AiurComposer): void;
}) {
  const viewerId = useSession().data?.user?.id;
  const available = Boolean(viewerId && privateGameConversationEnabled());
  const { openTask = openConversation } = usePanelNavigation();
  const { editTarget } = useChatVoiceTarget({
    canPost: false,
    draftGameId: available ? job.gameId : undefined,
  });
  const thread = useTaskThread();
  const failure = preflightFailureLine(job);
  const priorMessages = (
    <>
      <TaskThread jobId={job.id} rows={messages} />
      {failure && (
        <GlassChatMessage tone="agent" className="build-chat-row text agent" role="alert">
          <p>{failure}</p>
        </GlassChatMessage>
      )}
    </>
  );
  const draftRef = useRef<AiurComposer>(null);
  useEffect(() => {
    if (draftRef.current) restoreDraft(draftRef.current);
  }, [available, restoreDraft]);
  if (!available || !viewerId) {
    const composer = thread?.data.composer;
    return (
      <Conversation
        composerVisible={visible}
        composer={{
          jobId: job.id,
          reading,
          placeholder: 'Message the agent',
          sendDisabled: !composer,
          attachmentsEnabled: false,
          postText: async () => {
            throw new Error('Conversation unavailable');
          },
          ...composer,
          draftRef,
        }}
      >
        {priorMessages}
        {!thread && (
          <GlassChatMessage tone="system" role="status">
            Conversation unavailable.
          </GlassChatMessage>
        )}
      </Conversation>
    );
  }
  return (
    <GameConversation
      key={JSON.stringify([viewerId, job.gameId, job.id])}
      gameId={job.gameId}
      branchId={job.branchId}
      taskJobId={job.id}
      viewerId={viewerId}
      title={job.plan.title}
      active={visible}
      composerReading={reading}
      composerDraftRef={draftRef}
      dictationTarget={editTarget}
      priorMessages={priorMessages}
      onOpenJob={openTask}
    />
  );
}
