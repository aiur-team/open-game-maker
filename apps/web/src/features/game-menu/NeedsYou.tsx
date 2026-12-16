import { useEffect, useRef, useState, type TouchEvent } from 'react';
import { createPortal } from 'react-dom';
import type { CreatorCommand, QuestionSession } from '@ogm/contracts/browser';
import {
  GlassButton,
  GlassMenuItem,
  GlassLoadingRows,
  GlassMenuProgressOrb,
  GlassOrb,
  GlassPane,
  GlassPinnedNav,
  GlassRow,
  GlassSegmented,
  GlassStatus,
  GlassToast,
} from '../../components/glass';
import { Icon } from '../../components/Icon';
import { GlowBackdrop } from '../commands-inbox/GlowBackdrop';
import { ReviewInbox } from '../worker-builds/ReviewInbox';
import type { WorkerBuild } from '../worker-builds/BuildTracker';
import { commandSource, type ReviewCommand, type ReviewTarget } from '../worker-builds/review-command';
import type { WorkerReview } from '../worker-builds/useWorkerReviews';
import { firstQuestion, reviewCards, type ReviewCard } from './model';
import { useReviewDismissal } from './useReviewDismissal';
import { TaskReviewRow } from './TaskReviewRow';
import { TaskDecisionRow, TaskSessionRow } from './TaskOtherRows';
import { groupReviews } from './groupReviews';
import {
  groupTasks,
  taskCardContext,
  taskCardGame,
  taskCardTicket,
  type TaskContext,
  type TaskScope,
  type TaskSection,
} from './taskScopes';
import { TaskThumbnail } from './ReviewThumbnail';
import type { Ticket } from './useTaskImages';
import { useTaskFocus } from './useTaskFocus';
import type { TaskImage } from './taskImages';
import type { TaskHistoryItem } from './taskHistory';
import './game-menu.css';
export function NeedsYou({
  workers,
  reviews,
  commands,
  targets,
  decisions,
  directCommands,
  sessions,
  readOnlyReviewGames,
  error,
  incomplete,
  onDecision,
  onQuestions,
  gameTitles,
  gameCovers = new Map(),
  creatorId,
  executor,
  initialOpen = false,
  initialCard,
  onOpenChange,
  onCardLinked,
  scopeContext,
  sections = new Map(),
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
  /** The instance owner's Executor chat, folded to one bar under the list (core #2197); absent for everyone else. */
  executor?: { last?: string; onOpen(): void };
  onDecision(command: CreatorCommand, scopedKeys?: readonly string[]): void;
  onQuestions(session: QuestionSession): void;
  /** A link opened the list (#2275): it starts open, and `initialCard` (a card key or its last part) opens once loaded. */
  initialOpen?: boolean;
  initialCard?: string;
  onOpenChange?(open: boolean): void;
  /** The linked card was opened, or is not in the list. */
  onCardLinked?(): void;
  scopeContext?: TaskContext;
  sections?: ReadonlyMap<string, TaskSection>;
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
  const [selected, setSelected] = useState<ReviewCard>();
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
  const selectedOpener = useRef<HTMLButtonElement>(null);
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
    if (
      dismissal.hidden.has(card.key) ||
      ('command' in card &&
        dismissal.hidden.has(`${commandSource(card.command)}:${card.command.decision_id}:${card.command.version}`))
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
  const groups = groupTasks(scope, scopeContext, cards, visibleDecisions, visibleSessions, sections);
  const scopedCards = groups.flatMap((group) => group.cards);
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
  const earlier = scope === 'chat' ? history : [];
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
  const openCard = (card: ReviewCard, opener?: HTMLButtonElement) => {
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
    if (eligible && !hasMedia) onDecision(eligible, scopedKeys);
    else {
      selectedOpener.current = opener ?? null;
      setSelected(card);
    }
  };
  const openDecision = (command: CreatorCommand) => {
    onContextChange?.({
      gameId: command.game_id,
      ...(command.ticket ? { ticket: command.ticket } : {}),
      ...(command.job_id ? { jobId: command.job_id } : {}),
      title: command.title,
    });
    onDecision(command, scopedKeys);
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
    const named = (key: string) => key === initialCard || key.endsWith(`:${initialCard}`);
    const card = cards.find((item) => named(item.key));
    const decision = card ? undefined : visibleDecisions.find((item) => named(`${item.game_id}:${item.decision_id}`));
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
    if ('review' in card) dismissal.dismiss(card.key, card.title, card.image, card.review);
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
  return (
    <section className="game-menu-sec studio-needs-you" aria-label="Tasks">
      <GlassMenuItem
        ref={entry}
        className="studio-reviews-entry"
        aria-label={`Tasks, ${totalCount} open`}
        onClick={() => setOpen(true)}
      >
        <span className="studio-reviews-entry-icon">
          <Icon name="reviews" />
        </span>
        <strong>Tasks</strong>
        <GlassStatus tone="you">{totalCount}</GlassStatus>
        <Icon name="caretRight" />
      </GlassMenuItem>
      {open &&
        createPortal(
          <div
            ref={page}
            className="studio-reviews-page"
            role="dialog"
            aria-modal="true"
            aria-label="Tasks"
            data-executor={executor ? '' : undefined}
            data-task-scope={scope}
            data-studio-menu-boundary
            data-gm-overlay-allowed
            onFocusCapture={onFocusCapture}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                if (busy) return;
                setSelected(undefined);
                setOpen(false);
                entry.current?.focus();
              } else if (event.key === 'Tab') {
                event.stopPropagation();
                const buttons = [
                  ...(page.current?.querySelectorAll<HTMLElement>(
                    'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
                  ) ?? []),
                ];
                if (event.shiftKey && document.activeElement === buttons[0]) {
                  event.preventDefault();
                  buttons.at(-1)?.focus();
                } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
                  event.preventDefault();
                  buttons[0]?.focus();
                }
              }
            }}
          >
            <GlowBackdrop />
            <GlassPinnedNav>
              <GlassOrb
                ref={back}
                aria-label="Back to menu"
                disabled={busy}
                onClick={() => {
                  setSelected(undefined);
                  setOpen(false);
                  entry.current?.focus();
                }}
              >
                <svg
                  viewBox="0 0 24 24"
                  width="20"
                  height="20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M15 5l-7 7 7 7" />
                </svg>
              </GlassOrb>
              <h2>Tasks</h2>
              <span>{count}</span>
              <GlassMenuProgressOrb
                className="studio-tasks-menu"
                aria-label="Menu"
                badge={menuBadge || undefined}
                percent={menuProgress}
                disabled={busy}
                onClick={() => {
                  setSelected(undefined);
                  setOpen(false);
                  entry.current?.focus();
                }}
              />
            </GlassPinnedNav>
            <GlassSegmented
              label="Tasks scope"
              value={scope}
              block
              options={[
                { value: 'chat', label: 'This chat', disabled: !scopeContext?.ticket && !scopeContext?.jobId },
                {
                  value: 'game',
                  label: scopeContext ? gameTitles.get(scopeContext.gameId) || 'This game' : 'This game',
                  disabled: !scopeContext,
                },
                { value: 'all', label: 'All games' },
              ]}
              onValueChange={(value) => setScope(value as TaskScope)}
            />
            {error ? (
              <GlassPane>
                <p role="alert">Could not load all tasks.</p>
                {onRetry && <GlassButton onClick={onRetry}>Try again</GlassButton>}
              </GlassPane>
            ) : incomplete ? (
              <GlassLoadingRows label="Loading tasks…" />
            ) : null}
            {groups.map((items) => (
              <section key={items.title} aria-label={items.title}>
                <h3>
                  {items.title} <span>{items.cards.length + items.decisions.length + items.sessions.length}</span>
                </h3>
                {groupReviews(items.cards).map(({ card, position }) => (
                  <TaskReviewRow
                    key={card.key}
                    {...rowShared}
                    card={card}
                    position={position}
                    selected={selected?.key === card.key}
                    onOpen={openCard}
                    onDismiss={dismissCard}
                  />
                ))}
                {items.decisions.map((command) => (
                  <TaskDecisionRow
                    key={`${command.game_id}:${command.decision_id}`}
                    {...rowShared}
                    command={command}
                    onOpen={openDecision}
                    onDismiss={dismissDecision}
                  />
                ))}
                {items.sessions.map((session) => (
                  <TaskSessionRow
                    key={session.game_id}
                    {...rowShared}
                    session={session}
                    onOpen={onQuestions}
                    onDismiss={dismissSession}
                  />
                ))}
              </section>
            ))}
            {scope === 'chat' && historyLoading && <p role="status">Loading earlier rounds…</p>}
            {scope === 'chat' && historyError && (
              <GlassPane>
                <p role="alert">Could not load earlier rounds.</p>
                {onRetryHistory && <GlassButton onClick={onRetryHistory}>Try again</GlassButton>}
              </GlassPane>
            )}
            {earlier.length > 0 && (
              <section aria-label="Earlier rounds">
                <h3>
                  Earlier rounds <span>{earlier.length}</span>
                </h3>
                {earlier.map((item) => (
                  <GlassRow key={item.id} className="game-menu-rev studio-task-history">
                    <TaskThumbnail
                      image={
                        scopeContext?.ticket
                          ? taskImages.get(`${scopeContext.gameId}:${scopeContext.ticket}`)?.url
                          : undefined
                      }
                      clip={
                        scopeContext?.ticket
                          ? taskImages.get(`${scopeContext.gameId}:${scopeContext.ticket}`)?.clip
                          : false
                      }
                      cover={scopeContext ? gameCovers.get(scopeContext.gameId) : undefined}
                    />
                    <span className="game-menu-rev-text">
                      <strong className="game-menu-rev-title">{item.title}</strong>
                      <span className="game-menu-rev-sub">{item.summary}</span>
                    </span>
                  </GlassRow>
                ))}
              </section>
            )}
            {!error && !incomplete && count === 0 && earlier.length === 0 && (scope !== 'chat' || !historyLoading) && (
              <GlassPane>
                <h3>
                  {scope === 'chat'
                    ? 'No tasks in this chat'
                    : scope === 'game'
                      ? 'No tasks for this game'
                      : 'No tasks across your games'}
                </h3>
                <p>Reviews will appear here.</p>
              </GlassPane>
            )}
            {dismissal.error && (
              <p role="alert">
                {dismissal.error === 'undo'
                  ? 'Could not undo dismissal.'
                  : 'Could not dismiss review. Please try again.'}
              </p>
            )}
            {executor && !selected ? (
              <button
                type="button"
                className="ogm-glass-pane ogm-strong studio-tasks-executor"
                aria-label="Open the Executor chat"
                onClick={executor.onOpen}
              >
                <span className="studio-tasks-executor-orb">
                  <Icon name="chat" />
                </span>
                <span className="studio-tasks-executor-text">
                  <strong>Executor</strong>
                  {executor.last ? <span>{executor.last}</span> : null}
                </span>
                <Icon name="caretUp" />
              </button>
            ) : null}
            {dismissal.toast && (
              <GlassToast className="studio-review-toast">
                <span className="studio-review-toast-thumb">
                  {dismissal.toast.image ? (
                    dismissal.toast.clip ? (
                      <video src={dismissal.toast.image} muted playsInline preload="metadata" />
                    ) : (
                      <img src={dismissal.toast.image} alt="" />
                    )
                  ) : (
                    <Icon name="chat" />
                  )}
                </span>
                <span>Dismissed</span>
                <GlassButton
                  ref={undoButton}
                  size="sm"
                  onClick={() => {
                    back.current?.focus();
                    dismissal.undo();
                  }}
                >
                  Undo
                </GlassButton>
                <span className="studio-review-toast-progress" aria-hidden="true">
                  <span style={{ animationDuration: `${dismissal.toast.remaining}ms` }} />
                </span>
              </GlassToast>
            )}
            {selected && (
              <ReviewInbox
                embedded
                creatorId={creatorId}
                answerScope={{
                  scope,
                  context: scopeContext,
                  games: authorizedGames,
                  creatorId,
                  sessionId,
                  includeLedger: canReadLedger,
                }}
                onBusyChange={setBusy}
                onCurrentChange={(review, command, target) => {
                  const card = reviewCards(review ? [review] : [], command ? [command] : [], target ? [target] : [])[0];
                  if (!card) return;
                  const context = taskCardContext(card, scopeContext);
                  if (context) onContextChange?.(context);
                }}
                key={selected.key}
                workers={workers}
                reviews={scopedCards.flatMap((card) => ('review' in card ? [card.review] : []))}
                commands={scopedCards.flatMap((card) => ('command' in card ? [card.command] : []))}
                targets={scopedCards.flatMap((card) => ('target' in card ? [card.target] : []))}
                readOnlyReviewGames={readOnlyReviewGames}
                error={error}
                incomplete={incomplete}
                initialReview={'review' in selected ? selected.review : undefined}
                initialCommand={'command' in selected ? selected.command : undefined}
                initialTarget={'target' in selected ? selected.target : undefined}
                onClose={() => {
                  setSelected(undefined);
                  (selectedOpener.current?.isConnected ? selectedOpener.current : back.current)?.focus();
                }}
              />
            )}
          </div>,
          document.body,
        )}
    </section>
  );
}
