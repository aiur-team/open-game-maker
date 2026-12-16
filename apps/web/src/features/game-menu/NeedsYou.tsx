import { apiMediaProps } from '../../lib/api/origin';
import { useEffect, useRef, useState, type TouchEvent } from 'react';
import { createPortal } from 'react-dom';
import type { CreatorCommand, QuestionSession } from '@ogm/contracts/browser';
import { GlassButton, GlassMenuItem, GlassOrb, GlassPinnedNav, GlassStatus, GlassToast } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { GlowBackdrop } from '../commands-inbox/GlowBackdrop';
import { ReviewInbox } from '../worker-builds/ReviewInbox';
import type { WorkerBuild } from '../worker-builds/BuildTracker';
import { commandSource, targetSource, type ReviewCommand, type ReviewTarget } from '../worker-builds/review-command';
import type { WorkerReview } from '../worker-builds/useWorkerReviews';
import { decisionSub, firstQuestion, reviewCards, type ReviewCard } from './model';
import { reviewAge } from './review-age';
import { useReviewDismissal } from './useReviewDismissal';
import { ReviewThumbnail } from './ReviewThumbnail';
import { groupReviews } from './groupReviews';
import './game-menu.css';
function WaitAge({ age }: { age: string | undefined }) {
  if (!age) return null;
  return (
    <span className="studio-review-age">
      <svg
        viewBox="0 0 24 24"
        width="13"
        height="13"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 7.5v4.8l3 1.8" />
      </svg>
      {age}
    </span>
  );
}

function DismissIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

function reviewCardAge(card: ReviewCard, now: number): string | undefined {
  const postedAt =
    'review' in card
      ? card.review.kind === 'standalone-preview'
        ? card.review.preview.createdAt
        : card.review.round.postedAt
      : 'command' in card
        ? card.command.opened_at
        : undefined;
  return reviewAge(postedAt, now);
}

function reviewCardLabel(card: ReviewCard, now: number): string {
  const ticket =
    'review' in card
      ? card.review.kind === 'standalone-preview'
        ? card.review.preview.ticket
        : card.review.round.ticket
      : 'command' in card
        ? card.command.ticket
        : card.target.ticket;
  const age = reviewCardAge(card, now);
  return [card.title, card.sub, ticket ? `ticket ${ticket}` : undefined, age ? `waiting ${age}` : undefined]
    .filter(Boolean)
    .join(', ');
}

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
  onDecision(command: CreatorCommand): void;
  onQuestions(session: QuestionSession): void;
  /** A link opened the list (#2275): it starts open, and `initialCard` (a card key or its last part) opens once loaded. */
  initialOpen?: boolean;
  initialCard?: string;
  onOpenChange?(open: boolean): void;
  /** The linked card was opened, or is not in the list. */
  onCardLinked?(): void;
}) {
  const [open, setOpenState] = useState(initialOpen);
  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange?.(next);
  };
  const [selected, setSelected] = useState<ReviewCard>();
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [swipe, setSwipe] = useState<{ key: string; offset: number }>();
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
  const count = cards.length + visibleDecisions.length + visibleSessions.length;
  const groups = new Map<string, { cards: ReviewCard[]; decisions: CreatorCommand[]; sessions: QuestionSession[] }>();
  const group = (id: string) => {
    const key = id === 'core:pc' ? 'core' : id;
    if (!groups.has(key)) groups.set(key, { cards: [], decisions: [], sessions: [] });
    return groups.get(key)!;
  };
  for (const card of cards)
    group(
      'review' in card
        ? card.review.gameId
        : 'command' in card
          ? commandSource(card.command)
          : targetSource(card.target),
    ).cards.push(card);
  for (const command of visibleDecisions) group(commandSource(command)).decisions.push(command);
  for (const session of visibleSessions) group(session.game_id).sessions.push(session);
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
    if (eligible && !hasMedia) onDecision(eligible);
    else {
      selectedOpener.current = opener ?? null;
      setSelected(card);
    }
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
    else if (decision) onDecision(decision);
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
  return (
    <section className="game-menu-sec studio-needs-you" aria-label="Tasks">
      <GlassMenuItem
        ref={entry}
        className="studio-reviews-entry"
        aria-label={`Tasks, ${count} open`}
        onClick={() => setOpen(true)}
      >
        <span className="studio-reviews-entry-icon">
          <Icon name="reviews" />
        </span>
        <strong>Tasks</strong>
        <GlassStatus tone="you">{count}</GlassStatus>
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
            data-studio-menu-boundary
            data-gm-overlay-allowed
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
            </GlassPinnedNav>
            {error ? <p role="alert">Could not load all tasks.</p> : incomplete ? <p>Loading tasks…</p> : null}
            {[...groups].map(([id, items]) => (
              <section
                key={id}
                aria-label={
                  gameTitles.get(id) ||
                  items.sessions[0]?.game_title ||
                  items.decisions[0]?.game_title ||
                  (id === 'core' ? 'Open Game Maker' : id)
                }
              >
                <h3>
                  {gameTitles.get(id) ||
                    items.sessions[0]?.game_title ||
                    items.decisions[0]?.game_title ||
                    (id === 'core' ? 'Open Game Maker' : id)}{' '}
                  <span>{items.cards.length + items.decisions.length + items.sessions.length}</span>
                </h3>

                {groupReviews(items.cards).map(({ card, position }) => (
                  <div
                    className="studio-review-row"
                    key={card.key}
                    data-stack={position}
                    data-swipe={swipe?.key === card.key || undefined}
                    onTouchStart={(event) => {
                      const touch = event.touches[0];
                      if (
                        touch &&
                        (('review' in card && !readOnlyReviewGames.includes(card.review.gameId)) ||
                          ('command' in card &&
                            !card.command.decision_id.startsWith('report:') &&
                            (!('game_id' in card.command) || !readOnlyReviewGames.includes(card.command.game_id))))
                      )
                        swipeStart.current = { key: card.key, x: touch.clientX, y: touch.clientY };
                    }}
                    onTouchMove={(event) => {
                      const start = swipeStart.current;
                      const touch = event.touches[0];
                      if (!start || start.key !== card.key || !touch) return;
                      const dx = touch.clientX - start.x;
                      const dy = touch.clientY - start.y;
                      if (dx < 0 && Math.abs(dx) > Math.abs(dy))
                        setSwipe({ key: card.key, offset: Math.max(dx, -120) });
                    }}
                    onTouchCancel={() => {
                      swipeStart.current = undefined;
                      setSwipe(undefined);
                    }}
                    onTouchEnd={(event) => {
                      const start = swipeStart.current;
                      swipeStart.current = undefined;
                      setSwipe(undefined);
                      const touch = event.changedTouches[0];
                      if (
                        !start ||
                        start.key !== card.key ||
                        !touch ||
                        busy ||
                        dismissal.pending ||
                        dismissal.toast ||
                        (!('review' in card) && !('command' in card)) ||
                        ('review' in card && readOnlyReviewGames.includes(card.review.gameId)) ||
                        ('command' in card &&
                          'game_id' in card.command &&
                          readOnlyReviewGames.includes(card.command.game_id))
                      )
                        return;
                      const dx = touch.clientX - start.x;
                      const dy = touch.clientY - start.y;
                      if (dx > -80 || Math.abs(dx) <= Math.abs(dy)) return;
                      event.preventDefault();
                      if (selected?.key === card.key) setSelected(undefined);
                      if (page.current?.contains(document.activeElement)) back.current?.focus();
                      if ('review' in card) dismissal.dismiss(card.key, card.title, card.image, card.review);
                      else if ('command' in card) dismissCommand(card.command, card.key, card.title);
                    }}
                  >
                    <button
                      key={card.key}
                      type="button"
                      className="game-menu-rev"
                      style={swipe?.key === card.key ? { transform: `translateX(${swipe.offset}px)` } : undefined}
                      disabled={busy}
                      aria-label={reviewCardLabel(card, now)}
                      data-selected={selected?.key === card.key || undefined}
                      onClick={(event) => openCard(card, event.currentTarget)}
                    >
                      <ReviewThumbnail card={card} cover={gameCovers.get(id)} />
                      <span className="game-menu-rev-text">
                        <span className="game-menu-rev-title">{card.title}</span>
                        <span className="game-menu-rev-sub">
                          <WaitAge age={reviewCardAge(card, now)} />
                          {card.sub}
                        </span>
                      </span>
                    </button>
                    {'review' in card && !readOnlyReviewGames.includes(card.review.gameId) && (
                      <GlassOrb
                        className="studio-review-dismiss"
                        style={swipe?.key === card.key ? { transform: `translateX(${swipe.offset}px)` } : undefined}
                        disabled={busy || dismissal.pending || Boolean(dismissal.toast)}
                        aria-label={`Dismiss: ${card.title}`}
                        onClick={() => {
                          if (selected?.key === card.key) setSelected(undefined);
                          back.current?.focus();
                          dismissal.dismiss(card.key, card.title, card.image, card.review);
                        }}
                      >
                        <svg
                          viewBox="0 0 24 24"
                          width="18"
                          height="18"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                          aria-hidden="true"
                        >
                          <path d="M6 6l12 12M18 6 6 18" />
                        </svg>
                      </GlassOrb>
                    )}
                    {'command' in card &&
                      !card.command.decision_id.startsWith('report:') &&
                      (!('game_id' in card.command) || !readOnlyReviewGames.includes(card.command.game_id)) && (
                        <GlassOrb
                          className="studio-review-dismiss"
                          disabled={busy || dismissal.pending || Boolean(dismissal.toast)}
                          aria-label={`Dismiss: ${card.title}`}
                          onClick={() => {
                            back.current?.focus();
                            dismissCommand(card.command, card.key, card.title);
                          }}
                        >
                          <DismissIcon />
                        </GlassOrb>
                      )}
                  </div>
                ))}
                {items.decisions.map((command) => (
                  <div
                    key={`${command.game_id}:${command.decision_id}`}
                    className="studio-review-row"
                    data-swipe={swipe?.key === `${command.game_id}:${command.decision_id}` || undefined}
                    {...(command.decision_id.startsWith('report:') || readOnlyReviewGames.includes(command.game_id)
                      ? {}
                      : inboxSwipe(`${command.game_id}:${command.decision_id}`, () =>
                          dismissCommand(
                            command,
                            `${command.game_id}:${command.decision_id}`,
                            firstQuestion(command.question, 'Review this question'),
                          ),
                        ))}
                  >
                    <button
                      type="button"
                      className="game-menu-rev"
                      style={
                        swipe?.key === `${command.game_id}:${command.decision_id}`
                          ? { transform: `translateX(${swipe.offset}px)` }
                          : undefined
                      }
                      disabled={busy}
                      aria-label={`${firstQuestion(command.question, 'Review this question')}, ${command.title}${command.ticket ? `, ticket ${command.ticket}` : ''}`}
                      onClick={() => onDecision(command)}
                    >
                      <ReviewThumbnail
                        card={{ key: command.decision_id, title: command.question, sub: decisionSub(command), command }}
                        cover={gameCovers.get(id)}
                      />
                      <span className="game-menu-rev-text">
                        <span className="game-menu-rev-title">
                          {firstQuestion(command.question, 'Review this question')}
                        </span>
                        <span className="game-menu-rev-sub">
                          <WaitAge age={reviewAge(command.opened_at, now)} />
                          {decisionSub(command)}
                        </span>
                      </span>
                    </button>
                    {!command.decision_id.startsWith('report:') && !readOnlyReviewGames.includes(command.game_id) && (
                      <GlassOrb
                        className="studio-review-dismiss"
                        disabled={busy || dismissal.pending || Boolean(dismissal.toast)}
                        aria-label={`Dismiss: ${firstQuestion(command.question, 'Review this question')}`}
                        onClick={() => {
                          back.current?.focus();
                          dismissCommand(
                            command,
                            `${command.game_id}:${command.decision_id}`,
                            firstQuestion(command.question, 'Review this question'),
                          );
                        }}
                      >
                        <DismissIcon />
                      </GlassOrb>
                    )}
                  </div>
                ))}
                {items.sessions.map((session) => (
                  <div
                    key={session.game_id}
                    className="studio-review-row"
                    data-swipe={swipe?.key === `session:${session.game_id}` || undefined}
                    {...(!session.snapshot || readOnlyReviewGames.includes(session.game_id)
                      ? {}
                      : inboxSwipe(`session:${session.game_id}`, () => {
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
                        }))}
                  >
                    <button
                      type="button"
                      className="game-menu-rev"
                      style={
                        swipe?.key === `session:${session.game_id}`
                          ? { transform: `translateX(${swipe.offset}px)` }
                          : undefined
                      }
                      disabled={busy}
                      onClick={() => onQuestions(session)}
                    >
                      <span className="studio-review-thumb">
                        <span className="studio-review-thumb-fallback">
                          {gameCovers.get(id) && <img {...apiMediaProps(gameCovers.get(id))} alt="" />}
                          <Icon name="mic" />
                        </span>
                      </span>
                      <span className="game-menu-rev-text">
                        <span className="game-menu-rev-title">Quick voice chat</span>
                        <span className="game-menu-rev-sub">
                          <WaitAge age={reviewAge(session.opened_at, now)} />
                          {session.count} questions
                        </span>
                      </span>
                    </button>
                    {session.snapshot && !readOnlyReviewGames.includes(session.game_id) && (
                      <GlassOrb
                        className="studio-review-dismiss"
                        disabled={busy || dismissal.pending || Boolean(dismissal.toast)}
                        aria-label="Dismiss: Quick voice chat"
                        onClick={() => {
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
                        }}
                      >
                        <DismissIcon />
                      </GlassOrb>
                    )}
                  </div>
                ))}
              </section>
            ))}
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
                onBusyChange={setBusy}
                key={selected.key}
                workers={workers}
                reviews={reviews}
                commands={commands}
                targets={targets}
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
