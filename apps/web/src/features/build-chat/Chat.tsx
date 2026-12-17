import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';

import type { MemberBudgetStatus, MemberJob, VoiceTarget } from '@ogm/contracts';

import { queryClient } from '../../app/query';
import { GlassComposerCost, GlassPinnedNav, GlassSegmented } from '../../components/glass';
import { ChatHead } from './ChatHead';
import { api } from '../../lib/api/client';
import { admitJob, type AdmissionResult, type SupportedOffer } from '../scope-chat/admit';
import { energyRefusalText } from '../energy/api';
import { LimitReachedSheet } from '../energy/LimitReached';
import { clearSavedRequest, readSavedRequest, saveRefusedRequest, type SavedRequest } from '../energy/saved-request';
import { Offers } from '../scope-chat/Offers';
import { AllowanceStatus } from '../scope-chat/ScopeChat';
import { Conversation } from './Conversation';
import { useChatVoiceTarget } from './useChatVoiceTarget';
import { editorAssetDraftKey, removeChatAssets, type ChatAsset } from './asset-draft';
import type { EditDraft } from './dock';
import { editAdmissionKey, editJobRequest } from './edit';
import { budgetPauseLabel } from './job-status';
import { gameJobsQueryKey, isTerminal, myJobsQueryKey } from './jobs';
import { MessageRows } from './MessageList';
import { ConversationReviews } from '../worker-builds/ConversationReviews';
import { reduceMessages, subscribeChat, type StreamedChatMessage } from './stream';
import { useEditComposerEstimate } from './useEditComposerEstimate';
import './chat.css';

type Refusal = Extract<AdmissionResult, { kind: 'refused' }>;

const CONVERSATION_TABS = [
  { value: 'chat', label: 'Chat' },
  { value: 'reviews', label: 'Reviews' },
] as const;

export function Chat({
  jobId,
  job,
  draft,
  awaitingAdmittedJob = false,
  onBack,
  onAdmitted,
  onMessages,
  heading = true,
  conversationTitle,
  headerActions,
  suspendLimitSheet = false,
  showEditEstimate = false,
  composerReading = 'inline',
  dictationTarget,
  conversationVoiceTarget,
}: {
  jobId?: string;
  job?: MemberJob;
  draft?: EditDraft;
  awaitingAdmittedJob?: boolean;
  onBack(): void;
  onAdmitted?(jobId: string, draft: EditDraft): void;
  onMessages?(jobId: string, messages: StreamedChatMessage[]): void;
  // The dock keeps its own header; the conversation modal already names the job, so it hides this one.
  heading?: boolean;
  conversationTitle?: string;
  headerActions?: ReactNode;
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
  const canPost = streamId !== undefined && !(job && job.id === streamId && isTerminal(job.state));
  const assetDraftKey = editorAssetDraftKey(target.gameId, target.branchId, draft?.scopeKey);
  const composerRef = useRef<ComposerElement>(null);
  const estimateGameId =
    showEditEstimate && !canPost && !awaitingAdmittedJob && target.branchId === 'main' ? target.gameId : undefined;
  const estimate = useEditComposerEstimate(composerRef, estimateGameId);
  const costPills = estimateGameId ? <GlassComposerCost {...estimate} /> : null;
  const [messages, setMessages] = useState<StreamedChatMessage[]>([]);
  const [tab, setTab] = useState<'chat' | 'reviews'>('chat');
  const [pendingDraft, setPendingDraft] = useState<{ text: string; assets: readonly ChatAsset[] }>();
  const [refusal, setRefusal] = useState<Refusal>();
  const [waitingForAdmin, setWaitingForAdmin] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [admissionError, setAdmissionError] = useState('');
  const since = useRef(0);
  const admittingRef = useRef(false);
  const admissionKeyRef = useRef<{ text: string; key: string }>(undefined);
  const admissionReused = useRef(false);
  const mountedRef = useRef(true);
  // A request refused at zero Minerals is kept for this conversation: the sheet shows it until the reset, and the
  // composer offers it again after (#2255).
  const limitScope = draft
    ? `edit-${target.gameId}-${target.branchId}${draft.scopeKey ? `-${draft.scopeKey}` : ''}`
    : `job-${job?.id ?? streamId ?? ''}`;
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
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (streamId === undefined) return;
    since.current = 0;
    return subscribeChat(streamId, since.current, (message, sequence) => {
      since.current = Math.max(since.current, sequence);
      setMessages((current) => reduceMessages(current, message));
    });
  }, [streamId]);
  useEffect(() => {
    if (streamId !== undefined) onMessages?.(streamId, messages);
  }, [streamId, messages, onMessages]);
  const addMessage = (message: StreamedChatMessage) => setMessages((current) => reduceMessages(current, message));
  const removeMessage = (messageId: string) => {
    setMessages((current) => current.filter(({ id }) => id !== messageId));
    if (draft?.scopeKey) void queryClient.invalidateQueries({ queryKey: gameJobsQueryKey(target.gameId) });
  };
  const { voiceTarget, editTarget } = useChatVoiceTarget({
    job,
    canPost,
    draftGameId: streamId === undefined ? target.gameId : undefined,
    conversationVoiceTarget,
  });
  const admit = async (
    text: string,
    start: 'now' | 'at_reset',
    assets: readonly ChatAsset[] = [],
  ): Promise<string | undefined> => {
    if (admittingRef.current) throw new Error('admission in flight');
    admittingRef.current = true;
    setSubmitting(true);
    setAdmissionError('');
    // One key per instruction, so a retry after a lost response finds the job the first request created.
    if (admissionKeyRef.current?.text !== text)
      admissionKeyRef.current = { text, key: editAdmissionKey(draft, editTarget) };
    try {
      const result = await admitJob(editJobRequest(target, text, start, admissionKeyRef.current.key));
      if (result.kind === 'refused') {
        setPendingDraft({ text, assets });
        if (waitingForAdmin && result.error !== 'energy_limit_reached') {
          setAdmissionError('The build still exceeds the available allowance.');
        }
        setWaitingForAdmin(false);
        if (result.error === 'energy_limit_reached') {
          const saved = { text, resetsAt: result.resetsAt };
          saveRefusedRequest(limitScope, saved);
          setLimit(saved);
          setRefusal(undefined);
        } else {
          setRefusal(result);
        }
        return undefined;
      }
      clearSavedRequest(limitScope);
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
      const id = await admit(pendingDraft.text, start, pendingDraft.assets);
      if (id && !admissionReused.current) removeChatAssets(assetDraftKey, pendingDraft.assets);
    } catch {
      setAdmissionError('The build could not be started. Try again.');
    }
  };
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
    <>
      {limit && !suspendLimitSheet ? (
        <LimitReachedSheet
          resetsAt={limit.resetsAt}
          request={limit.text}
          remindUrl={editUrl}
          onEditByHand={() => {
            setLimit(undefined);
            if (`${window.location.pathname}${window.location.search}` !== editUrl) window.location.assign(editUrl);
          }}
          onClose={() => setLimit(undefined)}
        />
      ) : null}
      {refusal && !waitingForAdmin ? (
        <Offers
          offers={refusal.offers}
          message={energyRefusalText(refusal.window, refusal.resetsAt, refusal.reason)}
          disabled={submitting}
          onChoose={(offer) => void choose(offer)}
        />
      ) : null}
      {refusal && waitingForAdmin ? (
        <AllowanceStatus
          budget={budget.data}
          fallback={refusal}
          disabled={submitting}
          slot="edit"
          onTry={() => void retry('now')}
        />
      ) : null}
      {admissionError ? (
        <p className="scope-admission-error" role="alert">
          {admissionError}
        </p>
      ) : null}
    </>
  );

  return (
    <section className="build-chat-chat" aria-label={`${title} build chat`}>
      {heading ? (
        <ChatHead title={title} onBack={onBack} actions={headerActions} costPills={costPills} />
      ) : (
        costPills && <div className="build-chat-edit-cost">{costPills}</div>
      )}
      {(job?.aiurIssueNumber != null || (!heading && headerActions)) && (
        <GlassPinnedNav className="build-chat-tabs">
          {job?.aiurIssueNumber != null && (
            <GlassSegmented
              label="Conversation"
              value={tab}
              options={CONVERSATION_TABS}
              onValueChange={(value) => setTab(value as typeof tab)}
            />
          )}
          {!heading && headerActions}
        </GlassPinnedNav>
      )}
      {paused && (
        <p className="build-chat-paused" role="status">
          {paused}
        </p>
      )}
      {job?.aiurIssueNumber != null && (
        <div style={{ display: tab === 'reviews' ? 'contents' : 'none' }}>
          <ConversationReviews
            gameId={job.gameId}
            ticket={String(job.aiurIssueNumber)}
            creatorId={job.creatorId}
            jobId={job.id}
            visible={tab === 'reviews'}
          />
        </div>
      )}
      <div style={{ display: tab === 'chat' ? 'contents' : 'none' }}>
        <Conversation
          beforeComposer={admissionStatus}
          composer={{
            reading: composerReading,
            publishedChat: messages,
            placeholder: draft ? 'Ask for a change' : undefined,
            initialDraft: streamId ? undefined : savedReady ? savedRequest?.text : draft?.initialDraft,
            dictationTarget: dictationTarget ?? (draft?.scopeKey ? voiceTarget : undefined),
            sendDisabled: Boolean(draft?.scopeKey && streamId && (!job || isTerminal(job.state))),
            jobId: streamId ?? `edit-${target.gameId}-${target.branchId}`,
            voiceTarget: draft?.scopeKey ? undefined : voiceTarget,
            assetDraftKey,
            assetGame: target.gameId ? { id: target.gameId, name: draft?.title || target.gameId } : undefined,
            postText: postChatText,
            draftRef: composerRef,
            startJob: canPost && !draft?.scopeKey ? undefined : start,
            wasAdmissionReused: () => admissionReused.current,
            onOptimistic: addMessage,
            onPosted: addMessage,
            onFailed: removeMessage,
          }}
        >
          <MessageRows messages={messages} />
        </Conversation>
      </div>
    </section>
  );
}

async function postChatText(jobId: string, text: string, attachments?: string[]): Promise<StreamedChatMessage> {
  return api<StreamedChatMessage>(`/jobs/${encodeURIComponent(jobId)}/chat`, {
    method: 'POST',
    reauthenticate: true,
    json: { ...(text ? { text } : {}), ...(attachments ? { attachments } : {}) },
  });
}
