import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import type { MemberBudgetStatus, MemberJob, VoiceTarget } from '@ogm/contracts';

import { queryClient } from '../../app/query';
import { GlassChatMessage, GlassComposerCost } from '../../components/glass';
import { ChatHead } from './ChatHead';
import { ChatAdmissionStatus } from './ChatAdmissionStatus';
import { api } from '../../lib/api/client';
import type { AdmissionResult, SupportedOffer } from '../scope-chat/admit';
import { clearSavedRequest, readSavedRequest, saveRefusedRequest, type SavedRequest } from '../energy/saved-request';
import { Conversation } from './Conversation';
import { FinishedTaskConversation } from './FinishedTaskConversation';
import { useChatVoiceTarget } from './useChatVoiceTarget';
import { editorAssetDraftKey, removeChatAssets, type ChatAsset } from './asset-draft';
import type { EditDraft } from './dock';
import { admitFromChat, editAdmissionKey, editJobRequest, ownWords, savedRequestScope } from './edit';
import { preflightFailureLine } from './chat-work';
import { budgetPauseLabel } from './job-status';
import { gameJobsQueryKey, isTerminal, myJobsQueryKey } from './jobs';
import { TaskScope } from '../worker-builds/TaskScope';
import { TaskThread } from '../worker-builds/TaskThread';
import { useJobTicketViews } from './JobTicketViews';
import type { StreamedChatMessage } from './stream';
import { postChatText, useBuildChatMessages } from './useBuildChatMessages';
import { useChatConfirmation } from './useChatConfirmation';
import { useEditComposerEstimate } from './useEditComposerEstimate';
import { useFinishedTaskDraft } from './useFinishedTaskDraft';
import './chat.css';

type Refusal = Extract<AdmissionResult, { kind: 'refused' }>;

export function Chat({
  jobId,
  job,
  ticketJob,
  draft,
  openingRequest,
  awaitingAdmittedJob = false,
  jobReadError = false,
  onRetryJobRead,
  onBack,
  onAdmitted,
  onAttempt,
  onMessages,
  heading = true,
  conversationTitle,
  ticketHeaderVisible,
  suspendLimitSheet = false,
  showEditEstimate = false,
  composerReading = 'inline',
  dictationTarget,
  conversationVoiceTarget,
}: {
  jobId?: string;
  job?: MemberJob;
  ticketJob?: MemberJob;
  draft?: EditDraft;
  openingRequest?: { text: string; summary: string; expectedUserId: string };
  awaitingAdmittedJob?: boolean;
  jobReadError?: boolean | 'sign_in';
  onRetryJobRead?(): void;
  onBack(): void;
  onAdmitted?(jobId: string, draft: EditDraft): void;
  /** Every send attempt, whether the server admits, refuses or fails it. */
  onAttempt?(): void;
  onMessages?(jobId: string, messages: StreamedChatMessage[]): void;
  // The dock keeps its own header; the conversation modal already names the job, so it hides this one.
  heading?: boolean;
  conversationTitle?: string;
  ticketHeaderVisible?: boolean;
  suspendLimitSheet?: boolean;
  showEditEstimate?: boolean;
  composerReading?: 'inline' | 'stacked';
  dictationTarget?: VoiceTarget;
  conversationVoiceTarget?: VoiceTarget;
}) {
  const streamId = jobId ?? job?.id;
  const target: EditDraft = job
    ? { gameId: job.gameId, branchId: job.branchId, title: job.plan.title }
    : (draft ?? { gameId: '', branchId: 'main', title: '' });
  const title = conversationTitle ?? target.title;
  const terminalJob = job && job.id === streamId && isTerminal(job.state) ? job : undefined;
  const canPost = streamId !== undefined && !terminalJob;
  const assetDraftKey = editorAssetDraftKey(target.gameId, target.branchId, draft?.scopeKey);
  const { viewerId, composerRef, restoreDraft } = useFinishedTaskDraft(job, streamId);
  const confirmation = useChatConfirmation(viewerId, JSON.stringify([streamId, assetDraftKey, terminalJob?.id]));
  const canStart = !canPost && !terminalJob && !awaitingAdmittedJob;
  const estimateGameId = showEditEstimate && canStart && target.branchId === 'main' ? target.gameId : undefined;
  const estimate = useEditComposerEstimate(composerRef, estimateGameId);
  const scopedGameId = draft?.scopeKey ? target.gameId : undefined;
  const { messages, thinking, addMessage, removeMessage } = useBuildChatMessages(streamId, onMessages, scopedGameId);
  const ticketViews = useJobTicketViews(ticketJob ?? job, heading, ticketHeaderVisible, messages, onBack);
  const [pendingDraft, setPendingDraft] = useState<{ text: string; assets: readonly ChatAsset[] }>();
  const [refusal, setRefusal] = useState<Refusal>();
  const [waitingForAdmin, setWaitingForAdmin] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [admissionError, setAdmissionError] = useState('');
  const admittingRef = useRef(false);
  const admissionKeyRef = useRef<{ text: string; key: string }>(undefined);
  const admissionReused = useRef(false);
  const mountedRef = useRef(true);
  const openingStarted = useRef(false);
  const limitScope = savedRequestScope(draft && target, draft?.scopeKey, job?.id ?? streamId);
  const [savedRequest] = useState(() => readSavedRequest(limitScope));
  const savedReady = savedRequest !== undefined && Date.parse(savedRequest.resetsAt) <= Date.now();
  const [limit, setLimit] = useState<SavedRequest | undefined>(() => (savedReady ? undefined : savedRequest));
  const editUrl = `/g/${encodeURIComponent(target.gameId)}?mode=edit`;
  const budget = useQuery({
    queryKey: ['build-chat', 'edit-budget', target.gameId],
    queryFn: () => api<MemberBudgetStatus>('/budget/status'),
    enabled: waitingForAdmin,
    refetchInterval: waitingForAdmin ? 30_000 : false,
  });
  const paused = job && budgetPauseLabel(job);
  const workerNotice = preflightFailureLine(job);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const { voiceTarget, editTarget } = useChatVoiceTarget({
    job,
    canPost,
    draftGameId: streamId === undefined && !awaitingAdmittedJob ? target.gameId : undefined,
    conversationVoiceTarget: awaitingAdmittedJob ? undefined : conversationVoiceTarget,
  });
  const admit = async (
    text: string,
    start: 'now' | 'at_reset',
    assets: readonly ChatAsset[] = [],
  ): Promise<string | undefined> => {
    if (terminalJob) throw new Error('Finished tasks cannot admit chat messages');
    if (admittingRef.current) throw new Error('admission in flight');
    admittingRef.current = true;
    onAttempt?.();
    setSubmitting(true);
    setAdmissionError('');
    // One key per instruction, so a retry after a lost response finds the job the first request created.
    if (admissionKeyRef.current?.text !== text)
      admissionKeyRef.current = { text, key: editAdmissionKey(draft, editTarget) };
    try {
      const request = editJobRequest(target, text, start, admissionKeyRef.current.key, openingRequest?.summary);
      const result = await admitFromChat(request, openingRequest?.expectedUserId);
      if (result.kind === 'refused') {
        setPendingDraft({ text, assets });
        if (waitingForAdmin && result.error !== 'energy_limit_reached') {
          setAdmissionError('The build still exceeds the available allowance.');
        }
        setWaitingForAdmin(false);
        if (result.error === 'energy_limit_reached') {
          const saved = { text: ownWords(text), resetsAt: result.resetsAt };
          saveRefusedRequest(limitScope, saved);
          setLimit(saved);
          setRefusal(undefined);
        } else {
          setRefusal(result);
        }
        return undefined;
      }
      clearSavedRequest(limitScope);
      setLimit(undefined);
      admissionKeyRef.current = undefined;
      admissionReused.current = result.reused === true && result.samePlan !== true;
      setPendingDraft(undefined);
      setRefusal(undefined);
      setWaitingForAdmin(false);
      void queryClient.invalidateQueries({ queryKey: myJobsQueryKey });
      void queryClient.invalidateQueries({ queryKey: gameJobsQueryKey(target.gameId) });
      if (mountedRef.current) onAdmitted?.(result.jobId, target);
      return result.jobId;
    } catch (error) {
      if (draft?.scopeKey) void queryClient.invalidateQueries({ queryKey: gameJobsQueryKey(target.gameId) });
      throw error;
    } finally {
      admittingRef.current = false;
      setSubmitting(false);
    }
  };
  const retry = async (start: 'now' | 'at_reset') => {
    if (!pendingDraft) return;
    try {
      const id = await confirmation.withConfirmation(() => admit(pendingDraft.text, start, pendingDraft.assets));
      if (id && !admissionReused.current) removeChatAssets(assetDraftKey, pendingDraft.assets);
    } catch {
      setAdmissionError('The build could not be started. Try again.');
    }
  };
  const sendOpening = useEffectEvent((text: string) => {
    setPendingDraft({ text, assets: [] });
    const opening = confirmation.withConfirmation(() => admit(text, 'now'));
    void opening.catch(() => setAdmissionError('The build could not be started. Try again.'));
  });
  useEffect(() => {
    if (!openingRequest || streamId || awaitingAdmittedJob || openingStarted.current) return;
    openingStarted.current = true;
    sendOpening(openingRequest.text);
  }, [openingRequest, streamId, awaitingAdmittedJob]);
  const choose = (offer: SupportedOffer) => {
    if (offer === 'queue') return retry('at_reset');
    setAdmissionError('');
    setWaitingForAdmin(true);
  };
  const start = (text: string, assets?: readonly ChatAsset[]) =>
    streamId && draft?.scopeKey
      ? ((admissionReused.current = true), Promise.resolve(streamId))
      : admit(text, 'now', assets);

  const admissionStatus = (
    <ChatAdmissionStatus
      awaitingAdmittedJob={awaitingAdmittedJob}
      jobReadError={jobReadError}
      onRetryJobRead={jobReadError === 'sign_in' ? () => void confirmation.ask() : onRetryJobRead}
      limit={
        suspendLimitSheet ? undefined : limit && openingRequest ? { ...limit, text: openingRequest.summary } : limit
      }
      editUrl={editUrl}
      closeLimit={() => setLimit(undefined)}
      refusal={refusal}
      waitingForAdmin={waitingForAdmin}
      budget={budget.data}
      submitting={submitting || confirmation.confirming}
      choose={(offer) => void choose(offer)}
      retry={() => void retry('now')}
      admissionError={admissionError}
      opening={Boolean(openingRequest && !streamId)}
      canRetryOpening={Boolean(pendingDraft && !limit && !refusal)}
    />
  );

  return (
    <TaskScope layout={ticketViews.layout} thread={ticketViews.thread}>
      <section className="build-chat-chat" aria-label={`${title} build chat`}>
        <ChatHead title={title} gameId={target.gameId} onBack={onBack} heading={heading && !ticketViews.ticketChat}>
          {estimateGameId && <GlassComposerCost {...estimate} />}
        </ChatHead>
        {ticketViews.navigation}
        {paused && (
          <p className="build-chat-paused" role="status">
            {paused}
          </p>
        )}
        {ticketViews.content}
        <div style={{ display: ticketViews.showChat ? 'contents' : 'none' }}>
          {terminalJob && !draft?.scopeKey ? (
            <FinishedTaskConversation
              job={terminalJob}
              messages={messages}
              visible={ticketViews.showChat}
              reading={composerReading}
              restoreDraft={restoreDraft}
            />
          ) : (
            <Conversation
              composerVisible={ticketViews.showChat}
              confirmation={confirmation}
              beforeComposer={admissionStatus}
              composer={{
                reading: composerReading,
                publishedChat: messages,
                placeholder:
                  ticketViews.ticketChat || draft?.scopeKey
                    ? 'Message the agent'
                    : draft
                      ? 'Ask for a change'
                      : undefined,
                initialDraft:
                  streamId || openingRequest ? undefined : savedReady ? savedRequest?.text : draft?.initialDraft,
                dictationTarget: dictationTarget ?? (draft?.scopeKey ? voiceTarget : undefined),
                sendDisabled:
                  awaitingAdmittedJob ||
                  Boolean(openingRequest && !streamId) ||
                  Boolean(draft?.scopeKey && streamId && (!job || isTerminal(job.state))),
                jobId: streamId ?? `edit-${target.gameId}-${target.branchId}`,
                voiceTarget: draft?.scopeKey || awaitingAdmittedJob ? undefined : voiceTarget,
                assetDraftKey,
                assetGame: target.gameId ? { id: target.gameId, name: draft?.title || target.gameId } : undefined,
                postText: postChatText,
                draftRef: composerRef,
                startJob: terminalJob || (canPost && !draft?.scopeKey) ? undefined : start,
                wasAdmissionReused: () => admissionReused.current,
                onOptimistic: addMessage,
                onPosted: addMessage,
                onFailed: removeMessage,
              }}
            >
              <TaskThread jobId={job?.id} rows={messages} thinking={thinking} />
              {workerNotice && (
                <GlassChatMessage tone="agent" className="build-chat-row text agent">
                  <p>{workerNotice}</p>
                </GlassChatMessage>
              )}
            </Conversation>
          )}
        </div>
      </section>
    </TaskScope>
  );
}
