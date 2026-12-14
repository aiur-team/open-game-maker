import { useCallback, useEffect } from 'react';

import type { MemberJob } from '@ogm/contracts';

import { registerTestApi } from '../../app/testHook';
import { GlassButton, GlassPane } from '../../components/glass';
import { AIUR_CONVERSATION_TAG, AiurConversation, aiurElementRegistered, jobScope } from '../aiur/embed';
import { useAgentModelSettings } from './AgentModelSettings';
import { Bar } from './Bar';
import { Chat } from './Chat';
import { answerJobCommand } from './commands';
import { useDock } from './dock';
import { buildChatTitle } from './edit';
import { JobList } from './JobList';
import { isTerminal, useBudgetUnitLabel, useMyJobs } from './jobs';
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
  const selected =
    dock.openJobId !== undefined
      ? jobs.find(({ id }) => id === dock.openJobId)
      : draft &&
        jobs.find((job) => job.gameId === draft.gameId && job.branchId === draft.branchId && !isTerminal(job.state));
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
  const enableEmbed = Boolean(selected && chatJobId && !draft);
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
  const conversation = (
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
    <>
      <aside className="build-chat-dock" data-state={dock.view} inert={settingsOpen}>
        <GlassPane className="build-chat-panel" strong>
          {dock.view === 'chat' && (selected || draft) ? (
            <div className="build-chat-chat-layout">
              <div className="build-chat-landscape-list">
                <JobList jobs={jobs} unitLabel={unitLabel} onOpen={openJob} />
              </div>
              {nativeChat && settingsButton ? (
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
    </>
  );
}
