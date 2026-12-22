import { useEffect, useMemo, useRef, useState, type TouchEvent } from 'react';
import { createPortal } from 'react-dom';
import type { CreatorCommand, QuestionSession } from '@ogm/contracts/browser';
import { GlassMenuItem, GlassStatus, GlassTaskLoading, GlassTaskMessage, GlassTaskToast } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { sameRequest, taskCardMatches, taskDecisionMatches, taskQuestionSession } from './taskFeedRows';
import { ReviewInbox } from '../worker-builds/ReviewInbox';
import { TicketConversation, type ConversationTarget } from '../worker-builds/TicketConversation';
import { ReviewDrafts } from '../worker-builds/review-drafts';
import type { ReviewCardDraft } from '../worker-builds/review-card-model';
import type { WorkerBuild } from '../worker-builds/BuildTracker';
import type { PastTicket } from '../worker-builds/usePastTickets';
import { commandSource, type ReviewCommand, type ReviewTarget } from '../worker-builds/review-command';
import type { WorkerReview } from '../worker-builds/useWorkerReviews';
import { firstQuestion, reviewCards, type ReviewCard } from './model';
import { useReviewDismissal } from './useReviewDismissal';
import { RequestListRows, ScopedRequestRows } from './RequestListRows';
import { RequestListFrame } from './RequestListFrame';
import {
  groupRequests,
  taskCardContext,
  taskCardGame,
  taskCardTicket,
  type TaskContext,
  type TaskScope,
} from './taskScopes';
import { TaskHistoryRow } from './TaskHistoryRow';
import type { Ticket } from './useTaskImages';
import { useTaskFocus, restoreRequestFocus } from './useTaskFocus';
import type { TaskImage } from './taskImages';
import type { TaskHistoryItem } from './taskHistory';
import './game-menu.css';
import { RequestWorkRows } from './RequestWorkRows';
export function NeedsYou({
  workers,
  pastTasks = [],
  pastTasksError = false,
  reviews,
  commands,
  targets,
  decisions,
  directCommands,
  sessions,
  readOnlyReviewGames,
  error,
  incomplete,
  onQuestions,
  gameTitles,
  gameCovers = new Map(),
  creatorId,
  initialOpen = false,
  initialCard,
  onOpenChange,
  onCardLinked,
  scopeContext,
  taskImages = new Map(),
  history = [],
  historyLoading = false,
  historyError = false,
  onRetryHistory,
  onRetry,
  onContextChange,
  onScopeChange,
  onVisibleTicketsChange,
  authorizedGames = [],
  sessionId,
  canReadLedger = false,
  entryGameId,
  menuProgress,
  menuBadge,
}: {
  workers: WorkerBuild[];
  pastTasks?: readonly PastTicket[];
  pastTasksError?: boolean;
  reviews: readonly WorkerReview[];
  commands: readonly ReviewCommand[];
  targets: readonly ReviewTarget[];
  decisions: readonly CreatorCommand[];
  directCommands: readonly CreatorCommand[];
  sessions: readonly QuestionSession[];
  readOnlyReviewGames: readonly string[];
  error: boolean;
  incomplete: boolean;
  gameTitles: ReadonlyMap<string, string | undefined>;
  gameCovers?: ReadonlyMap<string, string | null | undefined>;
  creatorId?: string;
  onQuestions(session: QuestionSession): void;
  /** A link opened the list (#2275): it starts open, and `initialCard` (a card key or its last part) opens once loaded. */
  initialOpen?: boolean;
  initialCard?: string;
  onOpenChange?(open: boolean): void;
  /** The linked card was opened, or is not in the list. */
  onCardLinked?(): void;
  scopeContext?: TaskContext;
  taskImages?: ReadonlyMap<string, TaskImage>;
  history?: readonly TaskHistoryItem[];
  historyLoading?: boolean;
  historyError?: boolean;
  onRetryHistory?(): void;
  onRetry?(): void;
  onContextChange?(context: TaskContext): void;
  onScopeChange?(scope: TaskScope): void;
  onVisibleTicketsChange?(tickets: Ticket[]): void;
  authorizedGames?: readonly string[];
  sessionId?: string;
  canReadLedger?: boolean;
  entryGameId?: string;
  menuProgress?: number;
  menuBadge?: number;
}) {
  const [open, setOpenState] = useState(initialOpen);
  const [scope, setScope] = useState<TaskScope>(() =>
    scopeContext?.ticket || scopeContext?.jobId ? 'chat' : scopeContext ? 'game' : 'all',
  );
  const setOpen = (next: boolean) => {
    if (next) setScope(scopeContext?.ticket || scopeContext?.jobId ? 'chat' : scopeContext ? 'game' : 'all');
    setOpenState(next);
    onOpenChange?.(next);
  };
  useEffect(() => {
    if ((scope === 'chat' && !scopeContext?.ticket && !scopeContext?.jobId) || (scope === 'game' && !scopeContext))
      setScope('all');
  }, [scope, scopeContext]);
  const [listKind, setListKind] = useState<'tasks' | 'requests'>('requests');
  const [selected, setSelected] = useState<ReviewCard>();
  // The window outlives the request that opened it: answering there takes the request off the list.
  const [conversation, setConversation] = useState<ConversationTarget>();
  const drafts = useMemo(() => new Map<string, ReviewCardDraft>(), [creatorId, sessionId]);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [swipe, setSwipe] = useState<{ key: string; offset: number }>();
  useEffect(() => {
    if (open) onScopeChange?.(scope);
  }, [open, scope, onScopeChange]);
  const entry = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const swipeStart = useRef<{ key: string; x: number; y: number } | undefined>(undefined);
  useEffect(() => {
    if (open) back.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [open]);
  const dismissal = useReviewDismissal(() => {
    if (document.activeElement === undoButton.current) back.current?.focus();
  });
  const cards = reviewCards(reviews, commands, targets).filter((card) => {
    const command = 'command' in card ? card.command : 'review' in card ? card.review.taskCommand : undefined;
    if (
      dismissal.hidden.has(card.key) ||
      (command && dismissal.hidden.has(`${commandSource(command)}:${command.decision_id}:${command.version}`))
    )
      return false;
    if (!('review' in card) || card.review.kind === 'standalone-preview') return true;
    const buildId = card.review.kind === 'preview' ? card.review.preview.buildId : card.review.round.buildId;
    return !buildId || !dismissal.hidden.has(`${card.review.gameId}:standalone-preview:${buildId}`);
  });
  const visibleDecisions = decisions.filter(
    (command) => !dismissal.hidden.has(`${command.game_id}:${command.decision_id}:${command.version}`),
  );
  const visibleSessions = sessions.filter(
    (session) => !dismissal.hidden.has(`session:${session.game_id}:${session.snapshot}`),
  );
  const totalCount = entryGameId
    ? cards.filter((card) => taskCardGame(card) === entryGameId).length +
      visibleDecisions.filter((item) => item.game_id === entryGameId).length +
      visibleSessions.filter((item) => item.game_id === entryGameId).length
    : cards.length + visibleDecisions.length + visibleSessions.length;
  const retainSelection =
    selected &&
    (incomplete || error || busy) &&
    (authorizedGames.includes(taskCardGame(selected)) || taskCardGame(selected).startsWith('core')) &&
    !cards.some((card) => sameRequest(card, selected)) &&
    !visibleDecisions.some((command) => `${command.game_id}:${command.decision_id}` === selected.key);
  const groups = groupRequests(
    scope,
    scopeContext,
    retainSelection && selected ? [...cards, selected] : cards,
    visibleDecisions,
    visibleSessions,
    gameTitles,
  );
  const scopedCards = groups.flatMap((group) => group.cards);
  const shown =
    selected &&
    (scopedCards.find((card) => card.key === selected.key) ??
      scopedCards.find((card) => sameRequest(card, selected)) ??
      selected);
  const scopedKeys = [
    ...scopedCards.flatMap((card) =>
      'command' in card && !('source' in card.command) ? [`${card.command.game_id}:${card.command.decision_id}`] : [],
    ),
    ...groups.flatMap((group) => group.decisions.map((item) => `${item.game_id}:${item.decision_id}`)),
  ];
  const ticketRefs = [
    ...scopedCards.flatMap((card) => {
      const gameId = taskCardGame(card);
      const ticket = taskCardTicket(card);
      return ticket && !gameId.startsWith('core') ? [{ gameId, ticket }] : [];
    }),
    ...groups.flatMap((group) =>
      group.decisions.flatMap((item) => (item.ticket ? [{ gameId: item.game_id, ticket: item.ticket }] : [])),
    ),
    // Finished tasks ask for their own picture once their list is open.
    ...workers.flatMap(({ ticket: key, percent }) => {
      const gameId = key.slice(0, key.lastIndexOf(':'));
      const ticket = key.slice(key.lastIndexOf(':') + 1);
      const included =
        (scope === 'all' && listKind === 'tasks') ||
        (gameId === scopeContext?.gameId && (scope === 'game' || ticket === scopeContext.ticket));
      return included && percent !== 100 && ticket && !gameId.startsWith('core') ? [{ gameId, ticket }] : [];
    }),
    ...(scope === 'chat' && scopeContext?.ticket ? [{ gameId: scopeContext.gameId, ticket: scopeContext.ticket }] : []),
  ];
  const ticketsKey = JSON.stringify(open ? ticketRefs : []);
  useEffect(() => {
    onVisibleTicketsChange?.(JSON.parse(ticketsKey) as Ticket[]);
  }, [ticketsKey, onVisibleTicketsChange]);
  const groupsKey = groups
    .map(
      (group) =>
        `${group.title}:${group.cards.map((card) => card.key).join(',')}:${group.decisions.map((item) => item.decision_id).join(',')}`,
    )
    .join('|');
  const onFocusCapture = useTaskFocus(page, back, open, Boolean(selected), groupsKey);
  const count = groups.reduce(
    (total, group) => total + group.cards.length + group.decisions.length + group.sessions.length,
    0,
  );
  const gameName = scopeContext ? gameTitles.get(scopeContext.gameId) || 'This game' : 'This game';
  const dismissCommand = (command: ReviewCommand, key: string, title: string) => {
    if (selected?.key === key) setSelected(undefined);
    const hiddenKey = `${commandSource(command)}:${command.decision_id}:${command.version}`;
    const id = encodeURIComponent(command.decision_id);
    if ('source' in command) {
      const query = command.daemon === 'pc' ? '?daemon=pc' : '';
      dismissal.dismissInbox(
        hiddenKey,
        title,
        `/core/commands/${id}/dismiss${query}`,
        '/core/inbox-dismissals',
        'core',
        query,
        command.version,
      );
    } else {
      const game = encodeURIComponent(command.game_id);
      dismissal.dismissInbox(
        hiddenKey,
        title,
        `/games/${game}/commands/${id}/dismiss`,
        `/games/${game}/inbox-dismissals`,
        command.game_id,
        '',
        command.version,
      );
    }
  };
  const openCard = (card: ReviewCard) => {
    const context = taskCardContext(card, scopeContext);
    if (context) onContextChange?.(context);
    const reviewCommand = 'command' in card ? card.command : undefined;
    const direct =
      reviewCommand && !('source' in reviewCommand)
        ? directCommands.find(
            (command) => command.game_id === reviewCommand.game_id && command.decision_id === reviewCommand.decision_id,
          )
        : undefined;
    const eligible =
      direct ??
      (reviewCommand &&
      !('source' in reviewCommand) &&
      reviewCommand.text_only &&
      !readOnlyReviewGames.includes(reviewCommand.game_id)
        ? reviewCommand
        : undefined);
    const hasMedia = eligible?.options.some(
      (option) => option.media || option.playable || option.audio || option.audioClips?.length,
    );
    const questionSession = eligible && !hasMedia ? taskQuestionSession(eligible) : undefined;
    if (questionSession) onQuestions(questionSession);
    else {
      setSelected(card);
    }
  };
  const openDecision = (command: CreatorCommand) => {
    const session = taskQuestionSession(command);
    if (session) onQuestions(session);
    else openCard(reviewCards([], [command], [])[0]!);
  };
  // A link followed while the list is already mounted opens it too.
  useEffect(() => {
    if (initialOpen) setOpenState(true);
  }, [initialOpen]);
  const cardLinked = useRef(false);
  useEffect(() => {
    cardLinked.current = false;
  }, [initialCard]);
  useEffect(() => {
    if (!open || !initialCard || incomplete || cardLinked.current) return;
    cardLinked.current = true;
    const card = cards.find((item) => taskCardMatches(item, initialCard));
    const decision = card ? undefined : visibleDecisions.find((item) => taskDecisionMatches(item, initialCard));
    onCardLinked?.();
    if (card) openCard(card);
    else if (decision) openDecision(decision);
  });
  const inboxSwipe = (key: string, dismiss: () => void) => ({
    onTouchStart: (event: TouchEvent) => {
      const touch = event.touches[0];
      if (touch) swipeStart.current = { key, x: touch.clientX, y: touch.clientY };
    },
    onTouchMove: (event: TouchEvent) => {
      const start = swipeStart.current;
      const touch = event.touches[0];
      if (!start || start.key !== key || !touch) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (dx < 0 && Math.abs(dx) > Math.abs(dy)) setSwipe({ key, offset: Math.max(dx, -120) });
    },
    onTouchCancel: () => {
      swipeStart.current = undefined;
      setSwipe(undefined);
    },
    onTouchEnd: (event: TouchEvent) => {
      const start = swipeStart.current;
      swipeStart.current = undefined;
      setSwipe(undefined);
      const touch = event.changedTouches[0];
      if (!start || start.key !== key || !touch || busy || dismissal.pending || dismissal.toast) return;
      const dx = touch.clientX - start.x;
      if (dx <= -80 && Math.abs(dx) > Math.abs(touch.clientY - start.y)) {
        event.preventDefault();
        back.current?.focus();
        dismiss();
      }
    },
  });
  const dismissCard = (card: ReviewCard) => {
    if (selected?.key === card.key) setSelected(undefined);
    back.current?.focus();
    if ('review' in card && card.review.taskCommand) dismissCommand(card.review.taskCommand, card.key, card.title);
    else if ('review' in card) dismissal.dismiss(card.key, card.title, card.image, card.review);
    else if ('command' in card) dismissCommand(card.command, card.key, card.title);
  };
  const dismissDecision = (command: CreatorCommand) => {
    back.current?.focus();
    dismissCommand(
      command,
      `${command.game_id}:${command.decision_id}`,
      firstQuestion(command.question, 'Review this question'),
    );
  };
  const dismissSession = (session: QuestionSession) => {
    back.current?.focus();
    const game = encodeURIComponent(session.game_id);
    dismissal.dismissInbox(
      `session:${session.game_id}:${session.snapshot}`,
      'Quick voice chat',
      `/games/${game}/question-session/dismiss`,
      `/games/${game}/inbox-dismissals`,
      session.game_id,
      '',
      undefined,
      session.snapshot,
    );
  };
  const rowShared = {
    scope,
    multipleGames:
      open &&
      scope === 'all' &&
      new Set([
        ...cards.map(taskCardGame),
        ...visibleDecisions.map((item) => item.game_id),
        ...visibleSessions.map((item) => item.game_id),
      ]).size > 1,
    gameTitles,
    gameCovers,
    taskImages,
    now,
    busy,
    pending: dismissal.pending,
    hasToast: Boolean(dismissal.toast),
    readOnlyReviewGames,
    swipe,
    inboxSwipe,
  };
  const workRows = (
    <RequestWorkRows
      workers={workers}
      pastTasks={pastTasks}
      cards={[...cards, ...reviewCards([], visibleDecisions, [])]}
      scope={scope}
      context={scopeContext}
      gameTitles={gameTitles}
      gameCovers={gameCovers}
      taskImages={taskImages}
      creatorId={creatorId}
    />
  );
  const historyScope = {
    scope,
    context: scopeContext,
    games: authorizedGames,
    creatorId,
    sessionId,
    includeLedger: canReadLedger,
  };
  const selectedStillVisible = shown && (scopedCards.includes(shown) || scopedKeys.includes(shown.key));
  useEffect(() => {
    if (!selected || selectedStillVisible || busy || incomplete || error) return;
    setSelected(undefined);
    if (!conversation) back.current?.focus();
  }, [selected, selectedStillVisible, busy, incomplete, error, conversation]);
  const collapse = () => {
    setSelected(undefined);
    restoreRequestFocus(page.current, shown?.key ?? '', back.current);
  };
  const isReport =
    selected && 'command' in selected && !('source' in selected.command) && Boolean(selected.command.report);
  const detail = selected && (
    <ReviewInbox
      embedded
      inline={!isReport}
      allGames={scope === 'all'}
      creatorId={creatorId}
      answerScope={historyScope}
      onBusyChange={setBusy}
      onCurrentChange={(review, command, target) => {
        const card = reviewCards(review ? [review] : [], command ? [command] : [], target ? [target] : [])[0];
        if (!card) return;
        const context = taskCardContext(card, scopeContext);
        if (context) onContextChange?.(context);
      }}
      onShowInChat={setConversation}
      key={selected.key}
      workers={workers}
      reviews={scopedCards.flatMap((card) => ('review' in card ? [card.review] : []))}
      commands={[
        ...scopedCards.flatMap((card) => ('command' in card ? [card.command] : [])),
        ...groups.flatMap((group) => group.decisions),
      ]}
      targets={scopedCards.flatMap((card) => ('target' in card ? [card.target] : []))}
      readOnlyReviewGames={readOnlyReviewGames}
      error={error}
      incomplete={incomplete}
      initialReview={'review' in selected ? selected.review : undefined}
      initialCommand={'command' in selected ? selected.command : undefined}
      initialTarget={'target' in selected ? selected.target : undefined}
      onClose={collapse}
    />
  );
  const hasTasks =
    scope === 'game' &&
    (pastTasks.length > 0 || workers.some(({ ticket }) => ticket.startsWith(`${scopeContext?.gameId}:`)));
  const requestRows = {
    groups,
    scope,
    // The window has the card, with what is already chosen on it.
    selected: conversation ? undefined : shown,
    openKey: selected?.key,
    isReport: Boolean(isReport),
    detail,
    empty: !error && !incomplete && !hasTasks && (scope !== 'chat' || !historyLoading) && (
      <GlassTaskMessage
        title={
          scope === 'chat'
            ? 'No requests in this chat'
            : scope === 'game'
              ? `No requests for ${gameName}`
              : 'No requests across your games'
        }
        detail={
          scope === 'chat'
            ? 'Reviews for this conversation will appear here.'
            : scope === 'game'
              ? 'Reviews for this game will appear here.'
              : 'Reviews across your games will appear here.'
        }
      />
    ),
    rowShared,
    openCard,
    dismissCard,
    openDecision,
    dismissDecision,
    onQuestions,
    dismissSession,
  };
  const close = () => {
    setSelected(undefined);
    setConversation(undefined);
    setOpen(false);
    requestAnimationFrame(() => entry.current?.focus());
  };
  return (
    <section className="game-menu-sec studio-needs-you" aria-label="Tasks">
      <GlassMenuItem
        ref={entry}
        className="studio-reviews-entry"
        aria-label={`Requests, ${totalCount} open`}
        onClick={() => setOpen(true)}
      >
        <span className="studio-reviews-entry-icon">
          <Icon name="request" />
        </span>
        <strong>Requests</strong>
        <GlassStatus tone="you">{totalCount}</GlassStatus>
        <Icon name="caretRight" />
      </GlassMenuItem>
      {open &&
        createPortal(
          <ReviewDrafts value={drafts}>
            <RequestListFrame
              page={page}
              back={back}
              scope={scope}
              gameName={gameName}
              count={count}
              listKind={listKind}
              onListKindChange={setListKind}
              menuBadge={menuBadge}
              menuProgress={menuProgress}
              busy={busy}
              onFocusCapture={onFocusCapture}
              onClose={close}
              onEscape={selected ? collapse : close}
            >
              <main className="task-content">
                <div className={dismissal.toast ? 'task-list with-toast' : 'task-list'} data-scope={scope}>
                  {error ? (
                    <GlassTaskMessage
                      alert
                      title="Could not load tasks"
                      detail="Check your connection and try again."
                      onRetry={onRetry}
                    />
                  ) : incomplete ? (
                    <GlassTaskLoading label="Loading tasks…" />
                  ) : null}
                  {scope === 'chat' && workRows}
                  {listKind === 'requests' &&
                    (scope === 'chat' ? (
                      <RequestListRows
                        {...requestRows}
                        past={{
                          label: 'Past Requests',
                          count: history.length,
                          rows: history.map((item) => ({
                            key: item.id,
                            node: <TaskHistoryRow item={item} now={now} />,
                          })),
                        }}
                      />
                    ) : (
                      <ScopedRequestRows {...requestRows} answerScope={historyScope} />
                    ))}
                  {(scope === 'game' || (scope === 'all' && listKind === 'tasks')) && (
                    <>
                      {workRows}
                      {pastTasksError && (
                        <GlassTaskMessage
                          alert
                          title="Could not load past tasks"
                          detail="Check your connection and try again."
                          onRetry={onRetry}
                        />
                      )}
                    </>
                  )}
                  {scope === 'chat' && historyLoading && (
                    <p className="sub" role="status">
                      Loading past requests…
                    </p>
                  )}
                  {scope === 'chat' && historyError && (
                    <GlassTaskMessage
                      alert
                      title="Could not load past requests"
                      detail="Check your connection and try again."
                      onRetry={onRetryHistory}
                    />
                  )}
                  {dismissal.error && (
                    <p role="alert">
                      {dismissal.error === 'undo'
                        ? 'Could not undo dismissal.'
                        : 'Could not dismiss review. Please try again.'}
                    </p>
                  )}
                </div>
              </main>
              {dismissal.toast && (
                <GlassTaskToast
                  ref={undoButton}
                  label="Task dismissed"
                  onUndo={() => {
                    back.current?.focus();
                    dismissal.undo();
                  }}
                />
              )}
              {isReport && detail}
              {conversation && (
                <TicketConversation
                  ticket={conversation}
                  creatorId={creatorId}
                  onClose={() => {
                    setConversation(undefined);
                    requestAnimationFrame(() =>
                      (
                        page.current?.querySelector<HTMLElement>('.review-request-frame button') ?? back.current
                      )?.focus(),
                    );
                  }}
                />
              )}
            </RequestListFrame>
          </ReviewDrafts>,
          document.body,
        )}
    </section>
  );
}
