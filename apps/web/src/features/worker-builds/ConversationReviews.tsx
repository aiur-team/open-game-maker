import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { TicketRequestList } from './TicketRequestList';
import { commandReviewKey, isOpenReview, reviewRowKey, sameRequestKey } from './review-row-key';
import { useReviewLayout } from './TicketReviewLayout';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { CommandReviewEntry, GameCommand, GameCommandsPage } from '@ogm/contracts';
import { api, ApiError } from '../../lib/api/client';
import { REVIEW_LIST_MS, withDeadline } from '../../lib/api/deadline';
import { useSession } from '../../lib/api/session';
import type { Round } from '../../routes/review/RoundReviews';
import { taskHistory } from '../game-menu/taskHistory';
import {
  addCompletedAnswers,
  commandHistoryEntries,
  completedHistoryCommand,
  snapshotHistoryCommand,
  type CommandSnapshot,
} from './history-command-state';
import { ConversationReviewRows } from './ConversationReviewRows';
import { commandSource } from './review-command';
import { readPreviewHistory, rememberPreviewHistory } from './preview-history';
import { recentReviewAnswer, type RecentTicketAnswer } from './review-conversation-target';
import { answersRound, ticketRounds } from './ticket-rounds';
import {
  readSessionCommands,
  rememberScopedAnswer,
  scopedAnswerKey,
  type SentReview,
  type SessionAnsweredCommand,
} from './useAnsweredReviews';
import { useWorkerReviews, type WorkerReview } from './useWorkerReviews';
import { askedByCommand, linkVerdictRounds, orderThread } from './ticket-thread';
import type { TicketMessage } from './TicketConversationMessages';
import { decisionIdentity, historySendScope, useHistorySending } from './useHistorySending';
import './review-inbox.css';
import '../commands-inbox/review-deck.css';
import '../commands-inbox/review-glass.css';
import '../commands-inbox/decision-deck.css';

export function ConversationReviews({
  gameId,
  ticket,
  creatorId,
  jobId,
  recentAnswer,
  messages = [],
  renderMessage,
  onAnswered,
}: {
  gameId: string;
  ticket: string;
  creatorId?: string;
  jobId?: string;
  recentAnswer?: RecentTicketAnswer;
  /** The ticket chat, shown between the decisions in time order. */
  messages?: readonly TicketMessage[];
  renderMessage?(message: TicketMessage): ReactNode;
  onAnswered?(): void;
}) {
  const { data: session } = useSession();
  const { commands, reviews, ledger, history } = useConversationReviewQueries(gameId, ticket, creatorId);
  const scopeKey = JSON.stringify(['game', creatorId, session?.user?.id, session?.session?.id, gameId, ticket, jobId]);
  const currentScope = useRef(scopeKey);
  currentScope.current = scopeKey;
  const [inlineAnswer, setInlineAnswer] = useState<{ scope: string; answer: RecentTicketAnswer }>();
  const lockScope = historySendScope(creatorId, session?.session?.id, gameId, ticket, jobId);
  const { sending, answers: completed, retain, release, complete } = useHistorySending<GameCommand>(lockScope);
  const commandSnapshots = useRef(new Map<string, CommandSnapshot>());
  const currentAnswer = inlineAnswer?.scope === scopeKey ? inlineAnswer.answer : recentAnswer;
  const snapshotCommand = (command: GameCommand, review: SentReview) => {
    snapshotHistoryCommand(
      commandSnapshots.current,
      scopeKey,
      command,
      review,
      ledger.isSuccess ? answered : undefined,
    );
    retain(command);
  };
  const rememberCommand = (command: GameCommand, review: SentReview, pending: boolean) => {
    const key = JSON.stringify([scopeKey, ...decisionIdentity(command)]);
    const previousLedgerIds = commandSnapshots.current.get(key)?.previousLedgerIds;
    commandSnapshots.current.delete(key);
    if (creatorId && session?.user?.id === creatorId) {
      rememberScopedAnswer(
        creatorId,
        session.session?.id,
        { ...command, game_id: gameId, game_title: '' },
        review,
        pending,
        pending,
        previousLedgerIds,
      );
      complete(completedHistoryCommand(command, gameId, review, pending, previousLedgerIds));
    }
    if (currentScope.current === scopeKey) {
      void commands.refetch();
      void ledger.refetch();
    }
  };
  const rememberReview = (review: WorkerReview, choice?: string) => {
    if (review.taskCommand) {
      void commands.refetch();
      void ledger.refetch();
    } else if (choice) {
      const answer = recentReviewAnswer(review, choice, session?.session?.id);
      if (answer.kind === 'preview' && creatorId && session?.user?.id === creatorId)
        rememberPreviewHistory(creatorId, session.session?.id, gameId, ticket, answer);
      setInlineAnswer({ scope: scopeKey, answer });
    }
    void history.refetch();
    onAnswered?.();
  };
  const answered = (ledger.data?.reviews ?? []).filter(
    (item) => item.ticket === ticket || (!item.ticket && !!jobId && item.job_id === jobId),
  );
  const sessionAnswers =
    creatorId && session?.user?.id === creatorId
      ? readSessionCommands(scopedAnswerKey(creatorId, session.session?.id))
      : [];
  if (creatorId && session?.user?.id === creatorId) addCompletedAnswers(sessionAnswers, completed);
  addRecentAnswer(
    sessionAnswers,
    currentAnswer,
    Boolean(creatorId && session?.user?.id === creatorId),
    session?.session?.id,
  );
  const pastAnswers = taskHistory({ gameId, ticket, jobId }, [], answered, [], sessionAnswers);
  const recentReview =
    creatorId &&
    session?.user?.id === creatorId &&
    currentAnswer?.sessionId === session.session?.id &&
    (currentAnswer?.kind === 'round' || currentAnswer?.kind === 'preview')
      ? currentAnswer
      : undefined;
  const savedPreviews =
    creatorId && session?.user?.id === creatorId
      ? readPreviewHistory(creatorId, session.session?.id, gameId, ticket)
      : [];
  const recorded =
    recentReview?.kind === 'round'
      ? history.data?.rounds.some((round) => round.id === recentReview.id && Boolean(round.verdict))
      : history.data?.previewChanges?.some((change) => change.id === recentReview?.id);
  const commandEntries = commandHistoryEntries({
    commands: commands.data?.commands ?? [],
    sending,
    answers: sessionAnswers,
    snapshots: commandSnapshots.current,
    ledger: answered,
    gameId,
    ticket,
    jobId,
    scope: scopeKey,
  });
  const asked = [
    ...commandEntries.map(({ item }) => item),
    ...sessionAnswers.map(({ command, at }) => ({ ...command, answeredAt: at })),
  ];
  const { linkedReviews, linkedCommands } = linkVerdictRounds(
    reviews.reviews,
    commandEntries.filter((entry) => !entry.hidden).map(({ item }) => item),
  );
  const entries = orderThread(messages, [
    ...commandEntries.filter(({ item }) => !linkedCommands.has(item)),
    ...linkedReviews
      // Until the first read of the Commands is back, their round would show as another card.
      .filter((item) => !(isFirstRead(commands) && item.kind !== 'standalone-preview' && item.round.commandIds?.length))
      .filter((item) => item.taskCommand || !askedByCommand(item, asked))
      .filter((item) => (item.kind === 'standalone-preview' ? item.preview.ticket : item.round.ticket) === ticket)
      .filter((item) =>
        item.kind === 'standalone-preview'
          ? !history.data?.previewChanges?.some((change) => change.id === item.preview.buildId)
          : !history.data?.rounds.some((round) => round.id === item.round.id && Boolean(round.verdict)),
      )
      .filter(
        (item) =>
          item.kind !== 'standalone-preview' || !savedPreviews.some((answer) => answer.id === item.preview.buildId),
      )
      .filter(
        (item) =>
          !recentReview ||
          (recentReview.kind === 'round'
            ? item.kind === 'standalone-preview' || item.round.id !== recentReview.id
            : item.kind !== 'standalone-preview' || item.preview.buildId !== recentReview.id),
      )
      .map((item) => ({
        kind: 'review' as const,
        at: item.kind === 'standalone-preview' ? item.preview.createdAt : (item.round.postedAt ?? ''),
        item,
      })),
    ...pastAnswers.map((item) => ({
      kind: 'answered' as const,
      at: item.at,
      item,
      reviewKey: item.saved ? commandReviewKey(item.saved.command) : undefined,
    })),
    ...(recentReview && !recorded
      ? [
          {
            kind: 'recent-answer' as const,
            at: recentReview.at ?? '',
            item: recentReview,
          },
        ]
      : []),
    ...savedPreviews
      .filter(
        (answer) =>
          !(recentReview?.kind === 'preview' && recentReview.id === answer.id) &&
          !history.data?.previewChanges?.some((change) => change.id === answer.id),
      )
      .map((item) => ({ kind: 'recent-answer' as const, at: item.at ?? '', item })),
    ...(history.data?.previewChanges ?? []).map((item) => ({
      kind: 'changed-preview' as const,
      at: item.postedAt,
      item,
    })),
    ...(history.data?.rounds ?? [])
      // And an answer of this session would show twice before the saved answers are.
      .filter((round) => !(isFirstRead(ledger) && round.commandIds?.length))
      .filter((round) =>
        showsRound(round, answered, !reviews.loading && !reviews.error && !!creatorId, reviews.reviews),
      )
      .map((item) => ({ kind: 'answered-round' as const, at: item.verdictAt ?? item.postedAt ?? '', item })),
  ]);
  const rows = {
    entries,
    messages,
    renderMessage,
    rounds: history.data?.rounds ?? [],
    ledgerEntries: answered,
    scopeKey,
    gameId,
    ticket,
    creatorId,
    recentReview,
    savedPreviews,
    onCommandStart: snapshotCommand,
    onCommandFinish: release,
    onCommandAnswer: rememberCommand,
    onReviewAnswer: rememberReview,
    onAnswered,
  };
  return (
    <div className="conversation-inline-reviews" aria-label="Reviews">
      <ReviewRowsDisplay
        rows={rows}
        incomplete={commands.isError || Boolean(reviews.error) || ledger.isError || history.isError}
      />
    </div>
  );
}

function addRecentAnswer(
  answers: SessionAnsweredCommand[],
  recent: RecentTicketAnswer | undefined,
  authorized: boolean,
  sessionId?: string,
) {
  if (
    recent?.kind === 'command' &&
    authorized &&
    recent.sessionId === sessionId &&
    !answers.some(
      ({ command }) =>
        commandSource(command) === commandSource(recent.command) &&
        command.ticket === recent.command.ticket &&
        command.command_id === recent.command.command_id &&
        command.decision_id === recent.command.decision_id &&
        command.version === recent.command.version,
    )
  )
    answers.push(recent);
}

/** A round without its own verdict shows once: open, or as the ledger answer that answered it, or as superseded. */
function showsRound(
  round: Round,
  answered: readonly CommandReviewEntry[],
  reviewsKnown: boolean,
  open: readonly WorkerReview[],
) {
  if (answered.some((entry) => answersRound(round, entry))) return false;
  return (
    Boolean(round.verdict) ||
    (reviewsKnown && !open.some((review) => review.kind !== 'standalone-preview' && review.round.id === round.id))
  );
}

function ReviewRowsDisplay({
  rows,
  incomplete,
}: {
  rows: Parameters<typeof ConversationReviewRows>[0];
  incomplete: boolean;
}) {
  const layout = useReviewLayout();
  const entries = rows.entries.filter((entry) => entry.kind !== 'command' || !entry.hidden);
  const visibleOpen = entries.filter(isOpenReview);
  const active = visibleOpen.find((entry) => sameRequestKey(layout?.activeKey, reviewRowKey(entry))) ?? visibleOpen[0];
  const setCount = layout?.setRequestCount;
  // Before the paint that shows the request, so the message bar is never seen under it.
  useLayoutEffect(() => {
    setCount?.(visibleOpen.length);
    return () => setCount?.(0);
  }, [setCount, visibleOpen.length]);
  const problem = incomplete && <p role="alert">Some reviews could not be loaded.</p>;
  if (!layout)
    return (
      <>
        <ConversationReviewRows {...rows} />
        {problem}
      </>
    );
  return (
    <>
      {layout.tab === 'chat' && (
        <ConversationReviewRows {...rows} entries={entries.filter((entry) => !isOpenReview(entry))} />
      )}
      {layout.dock &&
        active &&
        layout.tab === 'chat' &&
        createPortal(
          <ConversationReviewRows {...rows} entries={[active]} mode="dock" pendingCount={visibleOpen.length} />,
          layout.dock,
        )}
      {/* Said once, beside the list it is about whenever that is on screen. */}
      {layout.list
        ? createPortal(
            <>
              <TicketRequestList {...rows} />
              {problem}
            </>,
            layout.list,
          )
        : problem}
    </>
  );
}

/** A read that was refused loads again on every poll, and what is on screen must stay there meanwhile. */
const isFirstRead = (read: UseQueryResult) => read.isLoading && !read.isFetched;

/** Only the instance's owner and administrators may read these lists; a maker's 403 is nothing to show, not a failed load. */
function noneUnlessOwner<T>(none: T) {
  return (error: unknown): T => {
    if (error instanceof ApiError && error.status === 403) return none;
    throw error;
  };
}

const NO_COMMANDS: GameCommandsPage = { commands: [] };
const NO_REVIEWS: { reviews: CommandReviewEntry[] } = { reviews: [] };
/** A refused list is not asked again every 30 s (issue 5185); an owner's keeps polling. */
const pollUnless =
  (refused: unknown) =>
  ({ state }: { state: { data?: unknown } }) =>
    state.data === refused ? false : 30_000;

function useConversationReviewQueries(gameId: string, ticket: string, creatorId?: string) {
  const commands = useQuery({
    queryKey: ['conversation-commands', creatorId, gameId],
    enabled: Boolean(creatorId),
    queryFn: ({ signal }) =>
      withDeadline(
        signal,
        (requestSignal) =>
          api<GameCommandsPage>(`/games/${encodeURIComponent(gameId)}/commands`, { signal: requestSignal }),
        REVIEW_LIST_MS,
      ).catch(noneUnlessOwner(NO_COMMANDS)),
    refetchInterval: pollUnless(NO_COMMANDS),
    retry: false,
  });
  const reviews = useWorkerReviews([{ id: gameId }], creatorId);
  const ledger = useQuery({
    queryKey: ['game-review-ledger', creatorId, gameId],
    enabled: Boolean(creatorId),
    queryFn: ({ signal }) =>
      withDeadline(
        signal,
        (requestSignal) =>
          api<{ reviews: CommandReviewEntry[] }>(`/games/${encodeURIComponent(gameId)}/reviews`, {
            signal: requestSignal,
          }),
        REVIEW_LIST_MS,
      ).catch(noneUnlessOwner(NO_REVIEWS)),
    refetchInterval: pollUnless(NO_REVIEWS),
    retry: false,
  });
  const history = useQuery(ticketRounds(gameId, ticket, creatorId));
  return { commands, reviews, ledger, history };
}
