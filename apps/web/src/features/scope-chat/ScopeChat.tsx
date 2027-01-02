import { useContext, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router';

import type { MemberBudgetStatus, ScopeChoices } from '@ogm/contracts';

import { GlassButton, GlassPane } from '../../components/glass';
import { api } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { answerJobCommand } from '../build-chat/commands';
import { Conversation } from '../build-chat/Conversation';
import { newGameAssetDraftKey } from '../build-chat/asset-draft';
import { useChatConfirmation } from '../build-chat/useChatConfirmation';
import { formatUnitCount } from '../build-chat/units';
import { AiurConversation, draftJobScope, jobScope, type AiurCommandAnswer } from '../aiur/embed';
import { admitNewGame, type AdmissionResult, type SupportedOffer } from './admit';
import { energyRefusalText, limitRefusalText } from '../energy/api';
import { LimitReachedSheet } from '../energy/LimitReached';
import { Offers } from './Offers';
import { ScopeTranscript } from './ScopeTranscript';
import { ScopeSessionContext, useScopeSendState, type ScopeSessionState } from './ScopeSessionContext';
import { useScopeSession } from './useScopeSession';
import './scope-chat.css';

type ScopeChatProps = {
  gameId: string;
  choices: ScopeChoices;
  canAnswerCommands?: boolean;
  onSession?(sessionId: string): void;
  onFinish?(input: {
    gameId: string;
    sessionId: string;
    scope: NonNullable<ReturnType<typeof useScopeSession>['scope']>;
    attempt: number;
    start: 'now' | 'at_reset';
    retainDraft(): void;
  }): Promise<AdmissionResult>;
};

export function ScopeChat(props: ScopeChatProps) {
  const session = useContext(ScopeSessionContext);
  return session ? <ScopeChatView {...props} scopeSession={session} /> : <StandaloneScopeChat {...props} />;
}

function StandaloneScopeChat(props: ScopeChatProps) {
  const scopeSession = useScopeSession(props.gameId, props.choices);
  const sendState = useScopeSendState();
  return <ScopeChatView {...props} scopeSession={{ ...scopeSession, ...sendState }} />;
}

function ScopeChatView({
  gameId,
  canAnswerCommands = false,
  onSession,
  onFinish,
  scopeSession,
}: ScopeChatProps & { scopeSession: ScopeSessionState }) {
  const navigate = useNavigate();
  const { data: session } = useSession();
  const [refusal, setRefusal] = useState<Extract<AdmissionResult, { kind: 'refused' }>>();
  const [attempt, setAttempt] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const composerSending = useRef(false);
  const [admissionError, setAdmissionError] = useState('');
  const [waitingForAdmin, setWaitingForAdmin] = useState(false);
  const budget = useQuery({
    queryKey: ['new-game', 'budget', gameId],
    queryFn: () => api<MemberBudgetStatus>('/budget/status'),
    enabled: waitingForAdmin,
    refetchInterval: waitingForAdmin ? 30_000 : false,
  });
  // The session can arrive without its user; reading it unguarded took the whole screen down.
  const voiceTarget = useMemo(
    () =>
      scopeSession.sessionId && session?.user?.id
        ? {
            kind: 'scope' as const,
            game_id: gameId === 'new-draft' ? scopeSession.sessionId : gameId,
            session_id: scopeSession.sessionId,
            creator_id: session.user.id,
          }
        : undefined,
    [gameId, scopeSession.sessionId, session?.user?.id],
  );
  // Dictation needs no builder, so on New Game the mic works before the draft opens (#2284). The API accepts this
  // reserved target for dictation only.
  const dictationTarget = useMemo(
    () =>
      gameId === 'new-draft' && session?.user?.id
        ? {
            kind: 'scope' as const,
            game_id: 'new-draft',
            session_id: 'new-draft',
            creator_id: session.user.id,
          }
        : undefined,
    [gameId, session?.user?.id],
  );

  useEffect(() => {
    if (scopeSession.sessionId) onSession?.(scopeSession.sessionId);
  }, [onSession, scopeSession.sessionId]);

  const confirmation = useChatConfirmation(session?.user?.id, scopeSession.jobId ?? gameId);
  const finishSignIn = (confirmed: boolean) => {
    confirmation.finish(confirmed);
    if (confirmed) void (scopeSession.jobId ? scopeSession.refresh() : scopeSession.tryAgain());
  };
  // Without a draft nothing works until the sign-in, so the step opens at once, and again when a message joins the
  // queue. An open draft waits for a send, so a poll never interrupts typing.
  const cannotOpen = scopeSession.status === 'reauthenticate' && !scopeSession.jobId;
  const askToSignIn = useEffectEvent(() => void confirmation.ask());
  useEffect(() => {
    if (cannotOpen) askToSignIn();
  }, [cannotOpen, scopeSession.turns.length]);

  const admit = async (start: 'now' | 'at_reset') => {
    if (
      submittingRef.current ||
      scopeSession.isSending() ||
      scopeSession.thinking ||
      !scopeSession.sessionId ||
      !scopeSession.scope
    )
      return;
    submittingRef.current = true;
    setSubmitting(true);
    setAdmissionError('');
    try {
      const result = onFinish
        ? await onFinish({
            gameId,
            sessionId: scopeSession.sessionId,
            scope: scopeSession.scope,
            attempt,
            start,
            retainDraft: scopeSession.retain,
          })
        : await admitNewGame(
            { gameId, sessionId: scopeSession.sessionId, scope: scopeSession.scope, attempt, start },
            { request: api, navigate },
          );
      if (result.kind === 'refused') {
        if (waitingForAdmin && result.error !== 'energy_limit_reached') {
          setAdmissionError('The build still exceeds the available allowance.');
        }
        setRefusal(result);
        setWaitingForAdmin(false);
      }
      if (!onFinish && result.kind === 'accepted') scopeSession.retain();
      setAttempt((current) => current + 1);
    } catch {
      setAdmissionError('The build could not be started. Try again.');
    } finally {
      if (onFinish) await scopeSession.refresh();
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const choose = (offer: SupportedOffer) => {
    if (offer === 'queue') return admit('at_reset');
    setAdmissionError('');
    setWaitingForAdmin(true);
  };

  const answer = (detail: AiurCommandAnswer) => {
    void answerJobCommand(detail.job_id, detail.command_id, detail.option_id, detail.review);
  };
  const failed =
    scopeSession.status === 'unavailable' ||
    scopeSession.status === 'limited' ||
    scopeSession.status === 'error' ||
    scopeSession.status === 'reauthenticate';
  const pendingSend = Boolean(scopeSession.pendingSend);
  const planReady = Boolean(scopeSession.scope) && !scopeSession.thinking && !pendingSend && !failed;
  const chooseSuggestion = async (text: string) => {
    if (scopeSession.isSending() || submittingRef.current || scopeSession.thinking || scopeSession.frozen || failed)
      return;
    scopeSession.setSending('suggestion', true);
    try {
      await confirmation.withConfirmation(() => scopeSession.send(text));
    } finally {
      scopeSession.setSending('suggestion', false);
    }
  };
  // One chat: the transcript, then the input bar. The bar is there from the first moment; what is typed before the
  // builder joins waits and goes out once it has (2026-12-10, Kevin: "i never even see an input").
  const conversation = (
    <Conversation
      logClassName="talk-log thread"
      confirmation={{ ...confirmation, finish: finishSignIn }}
      composer={{
        jobId: scopeSession.jobId ?? 'draft:pending',
        voiceTarget: scopeSession.jobId && !scopeSession.frozen ? voiceTarget : undefined,
        voicePending: !failed && !scopeSession.frozen && !scopeSession.jobId,
        dictationTarget: scopeSession.frozen ? undefined : dictationTarget,
        publishedChat: scopeSession.messages,
        placeholder: 'Type or talk',
        attachmentsEnabled: Boolean(scopeSession.jobId) && !failed && !scopeSession.frozen,
        assetDraftKey: newGameAssetDraftKey,
        assetGame: gameId === 'new-draft' ? undefined : { id: gameId },
        postText: (_jobId, ...message) => scopeSession.send(...message),
        onOptimistic: scopeSession.jobId && !failed && !scopeSession.frozen ? scopeSession.addMessage : undefined,
        onFailed: scopeSession.removeMessage,
        onSendingChange: (busy) => {
          composerSending.current = busy;
          scopeSession.setSending('composer', busy);
        },
        // The sending composer already locks itself. A replacement view must also respect that pending send.
        sendDisabled:
          scopeSession.frozen ||
          (pendingSend && !composerSending.current) ||
          submitting ||
          Boolean(refusal) ||
          waitingForAdmin,
      }}
    >
      <ScopeTranscript
        {...{ scopeSession, canAnswerCommands, failed }}
        suggestionBusy={pendingSend}
        suggestionsDisabled={submitting || Boolean(refusal) || waitingForAdmin}
        onSuggestion={chooseSuggestion}
        confirming={confirmation.confirming}
        planReady={planReady || submitting}
        onSignIn={() => void confirmation.ask()}
      />
    </Conversation>
  );

  return (
    <div className="talk-host">
      <section className="talk-chat" aria-label="Scope conversation">
        {/* Draft chat shares the app's Conversation and composer from the first render onward. */}
        <AiurConversation
          enabled={gameId !== 'new-draft' && Boolean(scopeSession.jobId)}
          scope={
            gameId === 'new-draft' && scopeSession.sessionId
              ? draftJobScope(scopeSession.sessionId, scopeSession.jobId ?? 'draft:pending')
              : jobScope(gameId, scopeSession.jobId ?? 'draft:pending', null)
          }
          title="New game"
          onAnswer={answer}
        >
          {conversation}
        </AiurConversation>
        {refusal?.error === 'energy_limit_reached' ? (
          // The agreed scope stays in this draft, so the sheet shows it saved (#2255).
          <LimitReachedSheet
            resetsAt={refusal.resetsAt}
            request={scopeSession.scope?.title}
            onEditByHand={
              gameId === 'new-draft' ? undefined : () => void navigate(`/g/${encodeURIComponent(gameId)}?mode=edit`)
            }
            onClose={() => setRefusal(undefined)}
          />
        ) : refusal && !waitingForAdmin ? (
          <Offers
            offers={refusal.offers}
            message={energyRefusalText(refusal.window, refusal.resetsAt, refusal.reason) ?? limitRefusalText(refusal)}
            disabled={submitting}
            onChoose={(offer) => void choose(offer)}
          />
        ) : null}
        {waitingForAdmin ? (
          <AllowanceStatus
            budget={budget.data}
            fallback={refusal}
            disabled={submitting}
            onTry={() => void admit('now')}
          />
        ) : null}
        {admissionError ? (
          <p className="scope-admission-error" role="alert">
            {admissionError}
          </p>
        ) : null}
        {(planReady || submitting) && (
          <footer className="scope-controls">
            <GlassButton
              className="btn new block"
              tone="create"
              block
              disabled={submitting || Boolean(refusal) || waitingForAdmin}
              onClick={() => void admit('now')}
            >
              {submitting ? 'Starting…' : 'Make the plan'}
            </GlassButton>
          </footer>
        )}
      </section>
    </div>
  );
}

export function AllowanceStatus({
  budget,
  fallback,
  disabled,
  slot = 'new_game',
  onTry,
}: {
  budget?: MemberBudgetStatus;
  fallback?: Extract<AdmissionResult, { kind: 'refused' }>;
  disabled: boolean;
  slot?: keyof MemberBudgetStatus['freeSlots'];
  onTry(): void;
}) {
  // An Energy block is the instance's, not the member allowance: keep its reason and reset, and let the player retry
  // once an admin has raised the limit (admission re-checks).
  const energy = fallback?.error === 'energy_limit_reached' ? fallback : undefined;
  const reset = energy ? energy.resetsAt : (budget?.resetsAt ?? fallback?.resetsAt);
  // A small increase can round to the same unit value; admission still checks the actual allowance on retry.
  const canTry =
    energy !== undefined ||
    (budget !== undefined &&
      (budget.freeSlots[slot] > 0 || budget.units >= (fallback?.remainingUnits ?? budget.units)));
  const status = energy
    ? energyRefusalText(energy.window, energy.resetsAt, energy.reason)
    : budget
      ? `${formatUnitCount(budget.units, budget.unitLabel)} remain`
      : 'Checking your allowance…';
  return (
    <GlassPane className="scope-allowance" role="region" aria-label="Allowance status">
      <b>{status}</b>
      {reset ? <span>Resets {new Date(reset).toLocaleString()}</span> : null}
      <GlassButton size="sm" disabled={disabled || !canTry} onClick={onTry}>
        Try again
      </GlassButton>
    </GlassPane>
  );
}
