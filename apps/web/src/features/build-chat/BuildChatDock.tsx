import { useCallback, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useMatch } from 'react-router';

import type { MemberJob } from '@ogm/contracts';

import { registerTestApi } from '../../app/testHook';
import { GlassButton, GlassPane } from '../../components/glass';
import { api } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { AIUR_CONVERSATION_TAG, AiurConversation, aiurElementRegistered, jobScope } from '../aiur/embed';
import { useAgentModelSettings } from './AgentModelSettings';
import { Bar } from './Bar';
import { Chat } from './Chat';
import { ChatHead } from './ChatHead';
import { ChatSignIn } from './ChatSignIn';
import { GameConversation } from './GameConversation';
import { answerJobCommand } from './commands';
import { conversationJobQueryKey } from './conversation';
import { useDock } from './dock';
import { buildChatTitle } from './edit';
import { privateGameConversationEnabled } from './game-conversation-flag';
import { needsChatConfirmation, useChatConfirmation } from './useChatConfirmation';
import { useChatVoiceTarget } from './useChatVoiceTarget';
import { lostGameConversationAccess } from './useGameConversation';
import { JobList } from './JobList';
import { isTerminal, useBudgetUnitLabel, useMyJobs } from './jobs';
import { ChatCovered } from './stop-composer-voice';
import type { StreamedChatMessage } from './stream';
import './dock.css';
import './chat.css';

const testState: {
  dockState: string;
  jobs: MemberJob[];
  messagesByJob: Record<string, StreamedChatMessage[]>;
} = { dockState: 'collapsed', jobs: [], messagesByJob: {} };
let testApiRegistered = false;

export function BuildChatDock() {
  const { jobs } = useMyJobs();
  const unitLabel = useBudgetUnitLabel();
  const dock = useDock();
  const { draft } = dock;
  const { data: session } = useSession();
  const viewerId = session?.user?.id;
  // review-screen.css hides the dock on both review links, and a call nobody can see must not go on listening.
  const covered = [useMatch('/:slug/review/*'), useMatch('/game/:gameId/review/:commandId')].some(Boolean);
  const privateConversation = privateGameConversationEnabled();
  // Scoped import updates are an explicit work action reached from the source-update control.
  const privateDraft = draft && !draft.scopeKey && !dock.openJobId && privateConversation ? draft : undefined;
  const { editTarget } = useChatVoiceTarget({ canPost: false, draftGameId: privateDraft?.gameId });
  const listed =
    dock.openJobId !== undefined
      ? jobs.find(({ id }) => id === dock.openJobId)
      : !privateDraft && draft
        ? jobs.find((job) => job.gameId === draft.gameId && job.branchId === draft.branchId && !isTerminal(job.state))
        : undefined;
  const openJobId = dock.openJobId;
  const opened = useQuery({
    queryKey: [...conversationJobQueryKey(openJobId ?? ''), viewerId, session?.session?.id, 'dock'],
    enabled: Boolean(privateConversation && viewerId && openJobId && !listed && dock.view === 'chat'),
    queryFn: ({ signal }) =>
      api<MemberJob>(`/jobs/${encodeURIComponent(openJobId!)}`, { expectedUserId: viewerId, signal }),
    retry: false,
  });
  // A failed background refetch keeps the loaded chat; only a lost-access answer hides it. The chat confirms a missing
  // sign-in itself.
  const lostAccess = lostGameConversationAccess(opened.error) && !needsChatConfirmation(opened.error);
  const selected =
    listed ?? (privateConversation && opened.isFetchedAfterMount && !lostAccess ? opened.data : undefined);
  const waitingForJob = privateConversation && viewerId && openJobId && !selected;
  const confirmation = useChatConfirmation(viewerId, openJobId ?? '');
  const reopen = () => void (needsChatConfirmation(opened.error) ? confirmation.ask() : opened.refetch());
  const { settingsOpen, settingsButton, settingsSheet } = useAgentModelSettings(
    dock.view === 'chat' ? selected : undefined,
  );

  testState.dockState = dock.view;
  testState.jobs = jobs;
  useEffect(() => {
    if (testApiRegistered || !window.__ogmHost) return;
    registerTestApi('jobs', {
      get dockState() {
        return testState.dockState;
      },
      get jobs() {
        return testState.jobs;
      },
      get messagesByJob() {
        return testState.messagesByJob;
      },
      open(jobId: string) {
        useDock.getState().openChat(jobId, testState.jobs);
      },
    });
    testApiRegistered = true;
  }, []);

  const recordMessages = useCallback((jobId: string, messages: StreamedChatMessage[]) => {
    testState.messagesByJob[jobId] = messages;
  }, []);

  if (dock.view === 'collapsed') return null;

  const openJob = (job: MemberJob) => dock.openChat(job.id, jobs);
  const chatJobId = dock.openJobId ?? selected?.id;
  const title = selected
    ? buildChatTitle(selected.branchId, selected.plan.title)
    : draft && buildChatTitle(draft.branchId, draft.title);
  const enableEmbed = Boolean(selected && chatJobId && !draft && !isTerminal(selected.state));
  const nativeChat = enableEmbed && aiurElementRegistered(AIUR_CONVERSATION_TAG);
  const chat = (
    <Chat
      key={dock.chatKey}
      jobId={chatJobId}
      job={selected}
      draft={draft}
      conversationTitle={title}
      onBack={() => dock.back(jobs)}
      onAdmitted={dock.admitted}
      onMessages={recordMessages}
      headerActions={settingsButton}
      suspendLimitSheet={settingsOpen}
      showEditEstimate
    />
  );
  const conversation = privateDraft ? (
    viewerId && (
      <GameConversation
        key={JSON.stringify([viewerId, privateDraft.gameId, privateDraft.branchId])}
        gameId={privateDraft.gameId}
        branchId={privateDraft.branchId}
        viewerId={viewerId}
        title={title ?? privateDraft.title}
        initialDraft={privateDraft.initialDraft}
        dictationTarget={editTarget}
        onBack={() => dock.back(jobs)}
        onOpenJob={(id) => dock.openChat(id, jobs)}
      />
    )
  ) : (
    <AiurConversation
      enabled={enableEmbed}
      scope={jobScope(
        selected?.gameId ?? draft?.gameId ?? '',
        chatJobId ?? '',
        selected?.aiurIssueNumber == null ? null : String(selected.aiurIssueNumber),
      )}
      title={title ?? ''}
      onAnswer={(detail) => void answerJobCommand(detail.job_id, detail.command_id, detail.option_id, detail.review)}
    >
      {chat}
    </AiurConversation>
  );
  return (
    <ChatCovered value={covered}>
      <aside className="build-chat-dock" data-state={dock.view} inert={settingsOpen}>
        <GlassPane className="build-chat-panel" strong>
          {dock.view === 'chat' && (selected || draft || waitingForJob) ? (
            <div className="build-chat-chat-layout">
              <div className="build-chat-landscape-list">
                <JobList jobs={jobs} unitLabel={unitLabel} onOpen={openJob} />
              </div>
              {waitingForJob ? (
                <section className="build-chat-chat" aria-label="Build chat">
                  <ChatHead title="Build chat" onBack={() => dock.back(jobs)} />
                  {confirmation.confirming ? (
                    <ChatSignIn viewerId={viewerId} sends={false} onFinish={confirmation.finish} />
                  ) : opened.isError ? (
                    <>
                      <p role="alert">The build conversation could not load.</p>
                      <GlassButton size="sm" onClick={reopen}>
                        Try again
                      </GlassButton>
                    </>
                  ) : (
                    <p role="status">Loading build conversation…</p>
                  )}
                </section>
              ) : nativeChat && settingsButton ? (
                <div className="build-chat-native-conversation">
                  <div className="build-chat-chat-head build-chat-native-actions">{settingsButton}</div>
                  {conversation}
                </div>
              ) : (
                conversation
              )}
            </div>
          ) : (
            <>
              <header className="build-chat-panel-head">
                <h3>Builds</h3>
                <GlassButton className="build-chat-close" size="sm" onClick={() => dock.close(jobs)}>
                  Close
                </GlassButton>
              </header>
              <Bar jobs={jobs} expanded={dock.view === 'expanded'} onToggle={() => dock.toggleList(jobs)} />
              {dock.view === 'expanded' ? <JobList jobs={jobs} unitLabel={unitLabel} onOpen={openJob} /> : null}
            </>
          )}
        </GlassPane>
      </aside>
      {settingsSheet}
    </ChatCovered>
  );
}
