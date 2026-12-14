import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import {
  commandPath,
  commandSource,
  targetPath,
  targetSource,
  type ReviewCommand,
  type ReviewTarget,
} from './review-command';
import { GlassButton, GlassDialog, GlassOrb } from '../../components/glass';
import { CommandReviewCard } from './CommandReviewCard';
import { TicketConversation, type ConversationTarget } from './TicketConversation';
import { AnsweredReviewCard } from './AnsweredReviewCard';
import { MissingMediaStatus, useMissingMedia } from './MissingMedia';
import { PreviewCard } from '../../routes/review/PreviewReviews';
import { RoundCard } from '../../routes/review/RoundReviews';
import type { WorkerReview } from './useWorkerReviews';
import {
  useAnsweredReviews,
  type AnsweredCommand,
  type SentReview,
  type SessionAnsweredCommand,
} from './useAnsweredReviews';
import type { WorkerBuild } from './BuildTracker';
import '../build-chat/conversation-modal.css';
import '../commands-inbox/review-deck.css';
import '../commands-inbox/review-glass.css';
import './review-inbox.css';
import './review-sheet.css';
import '../commands-inbox/decision-deck.css';
import { Icon } from '../../components/Icon';

export function ReviewInbox({
  reviews,
  commands,
  readOnlyReviewGames = [],
  onClose,
  targets = [],
  workers = [],
  error = false,
  incomplete = false,
  initialReview,
  initialCommand,
  initialTarget,
  embedded = false,
  onBusyChange,
  creatorId,
}: {
  reviews: readonly WorkerReview[];
  commands: readonly ReviewCommand[];
  readOnlyReviewGames?: readonly string[];
  onClose(): void;
  targets?: readonly ReviewTarget[];
  workers?: readonly WorkerBuild[];
  error?: boolean;
  incomplete?: boolean;
  initialReview?: WorkerReview;
  initialCommand?: ReviewCommand;
  initialTarget?: ReviewTarget;
  embedded?: boolean;
  onBusyChange?(busy: boolean): void;
  creatorId?: string;
}) {
  const [conversation, setConversation] = useState<ConversationTarget>();
  const [answered, setAnswered] = useState<ReadonlySet<string>>(() => new Set());
  const [answeredTickets, setAnsweredTickets] = useState<ReadonlySet<string>>(() => new Set());
  const [current, setCurrent] = useState<WorkerReview | undefined>(initialReview);
  const [newReviewKeys, setNewReviewKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [newCommandKeys, setNewCommandKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [command, setCommand] = useState<ReviewCommand | undefined>(initialCommand);
  const [sessionSavedCommand, setSessionSavedCommand] = useState<SessionAnsweredCommand>();
  const [savedCommand, setSavedCommand] = useState<AnsweredCommand>();
  const [sending, setSendingState] = useState(false);
  const setSending = useCallback(
    (value: boolean) => {
      setSendingState(value);
      onBusyChange?.(value);
    },
    [onBusyChange],
  );
  const busy = sending;
  const [target, setTarget] = useState<ReviewTarget | undefined>(initialTarget);
  const answeredReviewData = useAnsweredReviews(reviews, commands);
  const { savedCommands, sessionAnsweredCommands, rememberCommand } = answeredReviewData;
  const answeredReviews = reviews.filter((review) => answered.has(keyOf(review)));
  const answeredCommands = commands.filter((item) => answered.has(commandKey(item)));
  const pendingReviews = reviews.filter((review) => !answered.has(keyOf(review)));
  const pendingCommands = commands.filter((item) => !answered.has(commandKey(item)));
  const pendingTargets = targets.filter((item) => !answeredTickets.has(`${targetSource(item)}:${item.ticket}`));
  const queue = [
    ...pendingReviews.map((item) => ({ kind: 'review' as const, item, key: keyOf(item) })),
    ...pendingCommands.map((item) => ({
      kind: 'command' as const,
      item,
      key: commandKey(item),
    })),
    ...pendingTargets.map((item) => ({
      kind: 'target' as const,
      item,
      key: `target:${targetSource(item)}:${item.ticket}`,
    })),
  ];
  const answerRows = [
    ...answeredReviews.map((item) => ({ kind: 'review' as const, item, key: `answered-review:${keyOf(item)}` })),
    ...answeredCommands.map((item) => ({ kind: 'command' as const, item, key: commandKey(item) })),
    ...savedCommands
      .filter(
        (item) =>
          !answeredCommands.some(
            (command) => commandSource(command) === item.gameId && command.decision_id === item.review.decision_id,
          ),
      )
      .map((item) => ({ kind: 'saved-command' as const, item, key: `saved-command:${item.review.id}` })),
    ...sessionAnsweredCommands
      .filter(
        ({ command: item }) =>
          !answeredCommands.some(
            (answeredCommand) =>
              commandSource(answeredCommand) === commandSource(item) &&
              answeredCommand.decision_id === item.decision_id,
          ) &&
          !savedCommands.some(
            (saved) => saved.gameId === commandSource(item) && saved.review.decision_id === item.decision_id,
          ),
      )
      .map((item) => ({
        kind: 'session-command' as const,
        item,
        key: `session-command:${commandSource(item.command)}:${item.command.decision_id}`,
      })),
  ];
  const missingPaths = [
    ...pendingReviews.flatMap((review) =>
      !readOnlyReviewGames.includes(review.gameId) &&
      review.kind === 'round' &&
      review.round.track !== 'prototype-publish' &&
      review.round.buildId !== `live-${review.round.id}` &&
      ((!review.round.media.some((item) => item.role !== 'target') && !review.round.buildId) ||
        Boolean(review.round.buildId))
        ? [
            `/games/${encodeURIComponent(review.gameId)}/review-rounds/${encodeURIComponent(review.round.id)}/missing-media${review.round.buildId ? '?kind=build' : ''}`,
          ]
        : [],
    ),
    ...pendingCommands.flatMap((item) =>
      readOnlyReviewGames.includes(commandSource(item)) ||
      item.text_only ||
      item.options.every(({ media, audio, audioClips, playable }) => media || audio || audioClips?.length || playable)
        ? []
        : [commandPath(item, `/${encodeURIComponent(item.decision_id)}/missing-media`)],
    ),
    ...pendingTargets.map(targetPath),
  ];
  const missing = useMissingMedia(missingPaths);
  const missingStatus = (path: string) => (
    <MissingMediaStatus status={missing.statuses[path]} onRetry={() => missing.retry(path)} />
  );
  const activeKey = current
    ? keyOf(current)
    : command
      ? commandKey(command)
      : target
        ? `target:${targetSource(target)}:${target.ticket}`
        : undefined;
  const show = (entry: (typeof queue)[number] | (typeof answerRows)[number] | undefined) => {
    setCurrent(entry?.kind === 'review' ? entry.item : undefined);
    setCommand(
      entry?.kind === 'command'
        ? entry.item
        : entry?.kind === 'saved-command'
          ? commands.find(
              (item) => commandSource(item) === entry.item.gameId && item.decision_id === entry.item.review.decision_id,
            )
          : entry?.kind === 'session-command'
            ? commands.find(
                (item) =>
                  commandSource(item) === commandSource(entry.item.command) &&
                  item.decision_id === entry.item.command.decision_id,
              )
            : undefined,
    );
    setSavedCommand(entry?.kind === 'saved-command' ? entry.item : undefined);
    setSessionSavedCommand(entry?.kind === 'session-command' ? entry.item : undefined);
    setTarget(entry?.kind === 'target' ? entry.item : undefined);
  };
  const next = () => {
    const index = queue.findIndex((entry) => entry.key === activeKey);
    show(queue[index < 0 ? 0 : (index + 1) % queue.length]);
  };
  useEffect(() => {
    if (!activeKey && !savedCommand && !sessionSavedCommand && queue.length) show(queue[0]);
  });
  const queueControls = (
    <div className="worker-review-queue">
      <p aria-live="polite">{queue.length} left</p>
      {(queue.length > 1 || (activeKey && !queue.some((entry) => entry.key === activeKey))) && (
        <GlassButton disabled={busy} onClick={next}>
          Next
        </GlassButton>
      )}
    </div>
  );
  const collapsedAnswers = answerRows.length ? (
    <section className="worker-review-answers" aria-label="Answered reviews">
      {answerRows.map((entry) => {
        const title =
          entry.kind === 'saved-command'
            ? entry.item.review.title
            : entry.kind === 'session-command'
              ? entry.item.command.title
              : entry.kind === 'command'
                ? entry.item.title
                : entry.item.kind === 'standalone-preview'
                  ? (entry.item.preview.title ?? `Ticket ${entry.item.preview.ticket}`)
                  : (entry.item.round.question ?? `Ticket ${entry.item.round.ticket}`);
        const answer =
          entry.kind === 'saved-command'
            ? `${entry.item.review.likes.map(({ label }) => `Liked ${label}`).join(', ')}${entry.item.review.dislikes.length ? ` · disliked ${entry.item.review.dislikes.map(({ label, reason }) => `${label}${reason ? `: ${reason}` : ''}`).join(', ')}` : ''}${entry.item.review.notes ? ` · ${entry.item.review.notes}` : ''}`
            : entry.kind === 'review'
              ? 'Answered in this session'
              : entry.kind === 'session-command'
                ? sentSummary(entry.item.command, entry.item.review)
                : sentSummary(
                    entry.item,
                    sessionAnsweredCommands.find(
                      ({ command: sent }) =>
                        commandSource(sent) === commandSource(entry.item) &&
                        sent.decision_id === entry.item.decision_id,
                    )?.review,
                  );
        return <AnsweredReviewCard key={entry.key} title={title} summary={answer} onClick={() => show(entry)} />;
      })}
    </section>
  ) : null;
  useEffect(() => {
    if (sending) return;
    if (current && !answered.has(keyOf(current))) {
      const ticket = current.kind === 'standalone-preview' ? current.preview.ticket : current.round.ticket;
      const replacement =
        reviews.find((review) => keyOf(review) === keyOf(current)) ??
        reviews.find(
          (review) =>
            review.gameId === current.gameId &&
            (review.kind === 'standalone-preview' ? review.preview.ticket : review.round.ticket) === ticket,
        );
      if (!replacement) {
        if (!incomplete && !error) show(queue[0]);
      } else if (
        replacement.kind !== current.kind ||
        (replacement.kind !== 'standalone-preview' &&
          current.kind !== 'standalone-preview' &&
          replacement.round !== current.round) ||
        (replacement.kind !== 'round' && current.kind !== 'round' && replacement.preview !== current.preview)
      ) {
        if (revisionKeyOf(replacement) !== revisionKeyOf(current))
          setNewReviewKeys((seen) => new Set(seen).add(revisionKeyOf(replacement)));
        setCurrent(replacement);
      }
    } else if (command && !answered.has(commandKey(command))) {
      const replacement =
        commands.find(
          (item) => commandSource(item) === commandSource(command) && item.decision_id === command.decision_id,
        ) ??
        (command.ticket
          ? commands.find((item) => commandSource(item) === commandSource(command) && item.ticket === command.ticket)
          : undefined);
      if (!replacement) {
        if (!incomplete && !error) show(queue[0]);
      } else if (replacement !== command) {
        if (commandKey(replacement) !== commandKey(command))
          setNewCommandKeys((seen) => new Set(seen).add(commandKey(replacement)));
        setCommand(replacement);
      }
    } else if (
      target &&
      !targets.some((item) => targetSource(item) === targetSource(target) && item.ticket === target.ticket)
    ) {
      const replacement = queue.find((entry) => {
        if (entry.kind === 'review') {
          const ticket = entry.item.kind === 'standalone-preview' ? entry.item.preview.ticket : entry.item.round.ticket;
          return entry.item.gameId === targetSource(target) && ticket === target.ticket;
        }
        return (
          entry.kind === 'command' &&
          commandSource(entry.item) === targetSource(target) &&
          entry.item.ticket === target.ticket
        );
      });
      if (replacement) show(replacement);
      else if (!incomplete && !error) show(queue[0]);
    }
  });
  if (conversation) {
    return (
      <TicketConversation ticket={conversation} creatorId={creatorId} onClose={() => setConversation(undefined)} />
    );
  }
  if (target) {
    return (
      <ReviewDialog
        embedded={embedded}
        title="Needs Review"
        className="build-review-dialog"
        backdropClassName="job-conversation-backdrop"
        onClose={onClose}
      >
        <GlassOrb size="sm" className="worker-dialog-close" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </GlassOrb>
        {queueControls}
        <p>{target.title}</p>
        {missingStatus(targetPath(target))}
      </ReviewDialog>
    );
  }
  if (command && 'source' in command && command.options.some((option) => option.playable)) {
    return (
      <ReviewDialog
        embedded={embedded}
        title="Needs Review"
        className="build-review-dialog"
        backdropClassName="job-conversation-backdrop"
        onClose={onClose}
      >
        <GlassOrb size="sm" className="worker-dialog-close" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </GlassOrb>
        {queueControls}
        {newCommandKeys.has(commandKey(command)) ? (
          <p className="review-round-new" role="status">
            New round
          </p>
        ) : null}
        <p role="alert">The playable preview is unavailable.</p>
      </ReviewDialog>
    );
  }
  if (
    command &&
    (command.text_only ||
      command.options.every(
        ({ media, audio, audioClips, playable }) => media || audio || audioClips?.length || playable,
      ))
  ) {
    return (
      <ReviewDialog
        embedded={embedded}
        title="Needs Review"
        className="decision-deck build-review-dialog"
        backdropClassName="job-conversation-backdrop"
        onClose={() => {
          if (!busy) onClose();
        }}
      >
        <GlassOrb size="sm" className="worker-dialog-close" aria-label="Close" disabled={busy} onClick={onClose}>
          <Icon name="close" />
        </GlassOrb>
        <div className="decision-deck-body">
          {queueControls}
          {collapsedAnswers}
          {newCommandKeys.has(commandKey(command)) ? (
            <p className="review-round-new" role="status">
              New round
            </p>
          ) : null}
          {error && <p role="alert">Could not load all reviews.</p>}
          <CommandReviewCard
            key={`${commandSource(command)}:${command.decision_id}`}
            command={command}
            creatorId={creatorId}
            readOnly={readOnlyReviewGames.includes(commandSource(command))}
            onSendingChange={setSending}
            ticketState={
              workers.find((worker) => worker.ticket === `${commandSource(command)}:${command.ticket}`)?.state
            }
            onAnswered={(review) => {
              setAnswered((seen) => new Set(seen).add(commandKey(command)));
              rememberCommand(command, review);
              if (!('source' in command) && command.ticket)
                setConversation({ gameId: command.game_id, ticket: command.ticket, title: command.title });
              else if ('source' in command && command.ticket)
                setConversation({
                  source: 'core',
                  daemon: command.daemon,
                  ticket: command.ticket,
                  title: command.title,
                });
            }}
          />
        </div>
      </ReviewDialog>
    );
  }
  if (command) {
    return (
      <ReviewDialog
        embedded={embedded}
        title="Needs Review"
        className="build-review-dialog"
        backdropClassName="job-conversation-backdrop"
        onClose={onClose}
      >
        <GlassOrb size="sm" className="worker-dialog-close" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </GlassOrb>
        {queueControls}
        {collapsedAnswers}
        {newCommandKeys.has(commandKey(command)) ? (
          <p className="review-round-new" role="status">
            New round
          </p>
        ) : null}
        {missingStatus(commandPath(command, `/${encodeURIComponent(command.decision_id)}/missing-media`))}
      </ReviewDialog>
    );
  }
  if (!current) {
    return (
      <ReviewDialog
        embedded={embedded}
        title="Needs Review"
        className="decision-deck build-review-dialog"
        backdropClassName="job-conversation-backdrop"
        onClose={onClose}
      >
        <GlassOrb size="sm" className="worker-dialog-close" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </GlassOrb>
        {error ? <p role="alert">Could not load all reviews.</p> : null}
        {collapsedAnswers}
        {savedCommand ? (
          <section className="worker-review-saved">
            <p>{savedCommand.review.question}</p>
            <p>{savedCommand.review.likes.map(({ label }) => `Liked ${label}`).join(', ')}</p>
            {savedCommand.review.dislikes.map(({ label, reason }) => (
              <p key={label}>
                Disliked {label}
                {reason ? `: ${reason}` : ''}
              </p>
            ))}
            {savedCommand.review.notes ? <p>{savedCommand.review.notes}</p> : null}
            <p role="status">The worker already has this answer.</p>
          </section>
        ) : null}
        {sessionSavedCommand ? (
          <section className="worker-review-saved">
            <p>{sessionSavedCommand.command.question}</p>
            <p>{sentSummary(sessionSavedCommand.command, sessionSavedCommand.review)}</p>
            <p role="status">The worker already has this answer.</p>
          </section>
        ) : null}
        {queue.length === 0 && !error ? <p>All reviews answered.</p> : null}
      </ReviewDialog>
    );
  }
  const done = () => {
    const seen = new Set(answered).add(keyOf(current));
    setAnswered(seen);
    const ticket = current.kind === 'standalone-preview' ? current.preview.ticket : current.round.ticket;
    setAnsweredTickets((previous) => new Set(previous).add(`${current.gameId}:${ticket}`));
    setConversation({
      gameId: current.gameId,
      ticket,
      title: current.kind === 'standalone-preview' ? (current.preview.title ?? `Ticket ${ticket}`) : `Ticket ${ticket}`,
    });
  };
  return (
    <ReviewDialog
      embedded={embedded}
      title="Needs Review"
      className="decision-deck build-review-dialog"
      backdropClassName="job-conversation-backdrop"
      onClose={() => {
        if (!sending) onClose();
      }}
    >
      <GlassOrb size="sm" className="worker-dialog-close" aria-label="Close" disabled={sending} onClick={onClose}>
        <Icon name="close" />
      </GlassOrb>
      <div className="decision-deck-body">
        {queueControls}
        {collapsedAnswers}
        {newReviewKeys.has(revisionKeyOf(current)) ? (
          <p className="review-round-new" role="status">
            New round
          </p>
        ) : null}
        {current.kind === 'round' &&
        !readOnlyReviewGames.includes(current.gameId) &&
        !current.round.media.some((item) => item.role !== 'target') &&
        !current.round.buildId ? (
          missingStatus(
            `/games/${encodeURIComponent(current.gameId)}/review-rounds/${encodeURIComponent(current.round.id)}/missing-media`,
          )
        ) : current.kind === 'round' ? (
          <div key={keyOf(current)}>
            <RoundCard
              gameId={current.gameId}
              round={current.round}
              readOnly={readOnlyReviewGames.includes(current.gameId)}
              onAnswered={done}
              swipe
              onPendingChange={setSending}
              onPlay={onClose}
            />
            {!readOnlyReviewGames.includes(current.gameId) &&
              current.round.buildId &&
              current.round.track !== 'prototype-publish' &&
              current.round.buildId !== `live-${current.round.id}` &&
              missingStatus(
                `/games/${encodeURIComponent(current.gameId)}/review-rounds/${encodeURIComponent(current.round.id)}/missing-media?kind=build`,
              )}
          </div>
        ) : (
          <div key={keyOf(current)}>
            <PreviewCard
              gameId={current.gameId}
              preview={current.preview}
              readOnly={readOnlyReviewGames.includes(current.gameId)}
              onAnswered={done}
              swipe
              onPendingChange={setSending}
              media={current.kind === 'preview' ? current.round.media : []}
              {...(current.kind === 'preview' ? { roundId: current.round.id } : {})}
            />
          </div>
        )}
      </div>
    </ReviewDialog>
  );
}

function keyOf(review: WorkerReview): string {
  return `${review.gameId}:${review.kind}:${review.kind === 'round' ? review.round.id : review.preview.buildId}`;
}

function revisionKeyOf(review: WorkerReview): string {
  return review.kind === 'preview' ? `${keyOf(review)}:${review.round.id}` : keyOf(review);
}

function commandKey(command: ReviewCommand): string {
  return `command:${commandSource(command)}:${command.decision_id}:${command.version}`;
}

// The answer the deck just sent, in the ledger's words: what a core Command keeps, since only games have a ledger.
function sentSummary(command: ReviewCommand, review: SentReview | undefined): string {
  if (!review) return 'Answer saved in this session';
  const label = (id: string) => command.options.find((option) => option.id === id)?.label ?? id;
  return [
    review.likes.map((id) => `Liked ${label(id)}`).join(', '),
    review.dislikes.length
      ? `disliked ${review.dislikes.map(({ option_id: id, reason }) => `${label(id)}${reason ? `: ${reason}` : ''}`).join(', ')}`
      : '',
    review.notes ?? '',
    review.advance ? `Approved → ${review.advance[0]!.toUpperCase()}${review.advance.slice(1)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

function ReviewDialog({ embedded, ...props }: ComponentProps<typeof GlassDialog> & { embedded: boolean }) {
  const detail = useRef<HTMLElement>(null);
  const wideViewport = () => window.innerWidth >= 900 && window.innerWidth > window.innerHeight;
  const [wide, setWide] = useState(wideViewport);
  useEffect(() => {
    if (!embedded) return;
    detail.current?.focus();
  }, [embedded]);
  useEffect(() => {
    if (!embedded) return;
    const resize = () => setWide(wideViewport());
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [embedded]);
  if (!embedded) return <GlassDialog {...props} className={`conversation-dialog ${props.className ?? ''}`} />;
  return (
    <section
      ref={detail}
      role="dialog"
      aria-modal={!wide}
      aria-label={typeof props.title === 'string' ? props.title : 'Review'}
      className={`studio-review-detail job-conversation-dialog ${props.className ?? ''}`}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          props.onClose();
        } else if (event.key === 'Tab' && !wide) {
          const focusable = [
            ...(detail.current?.querySelectorAll<HTMLElement>(
              'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
            ) ?? []),
          ];
          const first = focusable[0];
          const last = focusable.at(-1);
          if (!first || !last) {
            event.preventDefault();
            detail.current?.focus();
          } else if (
            event.shiftKey &&
            (document.activeElement === first || document.activeElement === detail.current)
          ) {
            event.preventDefault();
            last.focus();
          } else if (
            !event.shiftKey &&
            (document.activeElement === last || document.activeElement === detail.current)
          ) {
            event.preventDefault();
            first.focus();
          }
        }
      }}
    >
      <h2>{props.title}</h2>
      {props.children}
    </section>
  );
}
