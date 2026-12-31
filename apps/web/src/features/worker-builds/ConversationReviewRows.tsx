import { Fragment, type ReactNode } from 'react';
import type { CommandReviewEntry, GameCommand } from '@ogm/contracts';
import { GlassTaskPast, GlassTaskCard } from '../../components/glass';
import { GlassReviewOutcome, ReviewGlyph } from '../../components/glass/GlassReviewCard';
import { RequestChatButton } from './request-row-actions';
import { GlassReplyButton } from '../../components/glass/GlassReviewThread';
import { useReviewLayout } from './TicketReviewLayout';
import { isOpenReview, ownReviewKey, reviewRowKey, sameRequestKey } from './review-row-key';
import { RoundCard, type Round } from '../../routes/review/RoundReviews';
import { PreviewCard } from '../../routes/review/PreviewReviews';
import type { PreviewChange, TaskHistoryItem } from '../game-menu/taskHistory';
import { reviewAge } from '../game-menu/review-age';
import { TaskThumbnail } from '../game-menu/ReviewThumbnail';
import { choiceLabel } from './decision-choice';
import { HistoricalReviewCard } from './HistoricalReviewCard';
import { HistoryCommandCard } from './HistoryCommandCard';
import type { RecentTicketAnswer } from './review-conversation-target';
import { roundAsks } from './ticket-rounds';
import { decisionImage, optionImage, roundImage, type MessageEntry } from './ticket-thread';
import type { TicketMessage } from './TicketConversationMessages';
import type { SentReview, SessionAnsweredCommand } from './useAnsweredReviews';
import type { WorkerReview } from './useWorkerReviews';
import { decisionIdentity } from './useHistorySending';
import { useGamePicture } from './useTaskHeader';

type RecentReview = Extract<RecentTicketAnswer, { kind: 'round' | 'preview' }>;
export type ConversationReviewEntry =
  | MessageEntry
  | { kind: 'command'; at: string; item: GameCommand; hidden: boolean; sending: boolean }
  | { kind: 'review'; at: string; item: WorkerReview }
  | { kind: 'answered'; at: string; item: TaskHistoryItem; reviewKey?: string }
  | { kind: 'recent-answer'; at: string; item: RecentReview }
  | { kind: 'changed-preview'; at: string; item: PreviewChange }
  | { kind: 'answered-round'; at: string; item: Round };

/** A request's verdict stays distinct in its compact history row and the illustrated request list. */
function decisionBadge(
  choice?: string,
  entry?: CommandReviewEntry,
):
  | {
      tone: 'done' | 'fail' | 'wait';
      label: string;
      icon?: 'up' | 'down';
    }
  | undefined {
  if (
    choice === 'Needs changes' ||
    choice === 'Needs work' ||
    entry?.dislikes.some(({ reason }) => reason?.startsWith('Needs changes'))
  )
    return { tone: 'wait', label: 'Needs changes' };
  if (choice === 'Looks right' || choice === 'Approved') return { tone: 'done', label: choice, icon: 'up' };
  if (choice === 'Thumbs down' || choice === 'Stopped' || (!choice && entry?.dislikes.length))
    return { tone: 'fail', label: 'Thumbs down', icon: 'down' };
  if (choice) return { tone: 'done', label: choice };
  if (entry) return { tone: 'wait', label: 'Note' };
  return undefined;
}

/** An earlier decision, as the approved board draws it (TicketChatHistory.dc.html lines 60 and 62). */
export function DecisionRow({
  title,
  choice,
  facts = [],
  note,
  at,
  image,
  cover,
  rowKey,
  expanded,
  onToggle,
  inList,
  round,
  roundNumber = round?.round,
  ledgerEntry,
}: {
  title: string;
  choice?: string;
  facts?: (string | undefined | false)[];
  note?: string;
  roundNumber?: number;
  at?: string;
  image?: string;
  /** The game's cover, for a request without a picture of its own, as in every list of requests. */
  cover?: string;
  rowKey?: string;
  expanded?: boolean;
  onToggle?(): void;
  inList?: boolean;
  round?: Round;
  ledgerEntry?: CommandReviewEntry;
}) {
  const layout = useReviewLayout();
  const quote = rowKey ? { key: rowKey, text: title, image } : undefined;
  const badge = decisionBadge(choice, ledgerEntry);
  const verdict = badge?.icon ? (
    <span role="img" aria-label={badge.icon === 'up' ? 'Thumbs up' : 'Thumbs down'} className="review-outcome-icon">
      <ReviewGlyph name={badge.icon} size={14} />
    </span>
  ) : (
    badge?.label
  );
  if (expanded && rowKey)
    return (
      <HistoricalReviewCard
        title={title}
        rowKey={rowKey}
        choice={choice}
        image={image}
        note={note ?? facts.filter(Boolean).join(' · ')}
        round={round}
        entry={ledgerEntry}
        inList={inList}
        onToggle={onToggle}
      />
    );
  if (inList && onToggle)
    return (
      <GlassTaskCard
        kind={image ? 'Image' : 'Question'}
        question={title}
        media={(image || cover) && <TaskThumbnail image={image} cover={cover} kind="Image" />}
        requestPast
        optionCount={0}
        requestBadge={
          badge?.icon ? (
            <GlassReviewOutcome verdict={badge.icon} />
          ) : badge?.tone === 'wait' ? (
            <GlassReviewOutcome verdict={badge.label === 'Needs changes' ? 'changes' : undefined} />
          ) : (
            badge?.label
          )
        }
        age={[roundNumber ? `Round ${roundNumber}` : undefined, reviewAge(at)].filter(Boolean).join(' · ')}
        openLabel={`Open past request: ${title}${badge ? `, ${badge.icon === 'up' ? 'Thumbs up' : badge.label}` : ''}`}
        onOpen={onToggle}
      />
    );
  return (
    <div
      className="history-part task-screen ogm-board past-w"
      id={!inList && rowKey && layout ? layout.sourceId(rowKey) : undefined}
    >
      <GlassTaskPast
        question={title}
        verdict={verdict}
        verdictTone={badge?.tone}
        onOpen={onToggle}
        expanded={expanded}
        when={[...facts, reviewAge(at)].filter(Boolean).join(' · ') || undefined}
        image={image ?? cover}
      />
      {quote && layout && <GlassReplyButton review onReply={() => layout.beginReply(quote)} />}
    </div>
  );
}

type RowProps = {
  entries: ConversationReviewEntry[];
  messages: readonly TicketMessage[];
  renderMessage?(message: TicketMessage): ReactNode;
  rounds: readonly Round[];
  ledgerEntries?: readonly CommandReviewEntry[];
  scopeKey: string;
  gameId: string;
  ticket: string;
  creatorId?: string;
  recentReview?: RecentReview;
  savedPreviews: RecentReview[];
  onCommandStart(command: GameCommand, review: SentReview): void;
  onCommandFinish(command: GameCommand): void;
  onCommandAnswer(command: GameCommand, review: SentReview, pending: boolean): void;
  onReviewAnswer(review: WorkerReview, choice?: string): void;
  onAnswered?(): void;
  mode?: 'chat' | 'dock' | 'list';
  pendingCount?: number;
};

export function ConversationReviewRows({ entries, ...props }: RowProps) {
  const cover = useGamePicture(props.gameId).image;
  return entries.map((entry) => (
    <ConversationReviewRow
      key={
        entry.kind === 'command'
          ? JSON.stringify([props.scopeKey, ...decisionIdentity(entry.item).slice(0, -1)])
          : reviewRowKey(entry)
      }
      entry={entry}
      cover={cover}
      {...props}
    />
  ));
}

function ConversationReviewRow({
  entry,
  messages,
  renderMessage,
  rounds,
  ledgerEntries = [],
  scopeKey,
  gameId,
  ticket,
  creatorId,
  recentReview,
  savedPreviews,
  onCommandStart,
  onCommandFinish,
  onCommandAnswer,
  onReviewAnswer,
  onAnswered,
  mode = 'chat',
  pendingCount,
  cover,
}: Omit<RowProps, 'entries'> & { entry: ConversationReviewEntry; cover?: string }) {
  const layout = useReviewLayout();
  const roundOf = (decisionId?: string) =>
    decisionId ? rounds.find((round) => roundAsks(round, decisionId)) : undefined;
  const rowKey = reviewRowKey(entry);
  const inList = mode === 'list';
  const openKey = inList ? layout?.expandedList : layout?.expandedPast;
  const expanded = isOpenReview(entry) ? sameRequestKey(openKey, rowKey) : openKey === rowKey;
  const toggle =
    layout && mode !== 'dock'
      ? () => {
          const set = inList ? layout.setExpandedList : layout.setExpandedPast;
          set(expanded ? undefined : rowKey);
        }
      : undefined;
  const historyProps = { rowKey, expanded, onToggle: toggle, inList, cover };
  const source = layout && mode !== 'list' ? layout.sourceId(rowKey) : undefined;
  if (entry.kind === 'message') return <Fragment key={`message:${entry.key}`}>{renderMessage?.(entry.item)}</Fragment>;
  if (entry.kind === 'recent-answer')
    return (
      <DecisionRow
        {...historyProps}
        key={`recent:${entry.item.kind}:${entry.item.id}`}
        title={entry.item.title}
        choice={choiceLabel(entry.item.choice)}
        facts={['You']}
        at={entry.item.at}
      />
    );
  if (entry.kind === 'changed-preview') {
    const choice =
      recentReview?.kind === 'preview' && recentReview.id === entry.item.id
        ? recentReview.choice
        : savedPreviews.find((answer) => answer.id === entry.item.id)?.choice;
    return (
      <DecisionRow
        {...historyProps}
        key={`changed-preview:${entry.item.id}`}
        title={`Task ${ticket}`}
        choice={choice && choiceLabel(choice)}
        facts={['Changed per notes']}
        at={entry.at}
      />
    );
  }
  if (entry.kind === 'command')
    return (
      <div
        id={source}
        key={JSON.stringify([scopeKey, ...decisionIdentity(entry.item).slice(0, -1)])}
        hidden={entry.hidden}
      >
        <fieldset disabled={entry.sending} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
          <HistoryCommandCard
            command={{ ...entry.item, game_id: gameId, game_title: '' }}
            round={
              (rounds.find(({ id }) => id === entry.item.review_round_id) ?? roundOf(entry.item.decision_id))?.round
            }
            creatorId={creatorId}
            {...layout?.draftProps(scopeKey, rowKey)}
            collapsed={mode === 'dock' ? layout?.collapsed : false}
            onToggleCollapsed={
              layout
                ? mode === 'dock'
                  ? () => layout.setCollapsed(!layout.collapsed)
                  : inList
                    ? toggle
                    : undefined
                : undefined
            }
            pendingCount={pendingCount}
            actions={
              inList && layout ? (
                <RequestChatButton iconOnly onClick={() => layout.showInChat(rowKey, true)} />
              ) : undefined
            }
            onSend={(current) => ({
              start: (review) => onCommandStart(current, review),
              settled: () => onCommandFinish(current),
              result: (review, pending) => onCommandAnswer(current, review, pending),
            })}
            onAnswered={() => onAnswered?.()}
          />
        </fieldset>
      </div>
    );
  if (entry.kind === 'answered') {
    const { item } = entry;
    const saved = item.saved;
    const round = historyRound(rounds, item, saved);
    const roundNumber = round?.round ?? saved?.command.taskRound;
    const said = messages.some(({ decision }) => item.id === `answer:${decision?.id}`);
    // ponytail: "You" is any answer on the creator's side, as the chat bubbles read; the ledger stores no name.
    const ledgerEntry = ledgerEntries.find(({ id }) => item.id === `answer:${id}`);
    if (expanded && saved?.review)
      return (
        <div id={source} key={rowKey}>
          <HistoryCommandCard
            command={saved.command}
            creatorId={creatorId}
            answer={saved.review}
            readOnly
            onAnswered={() => {}}
            onSend={() => undefined}
            onToggleCollapsed={toggle}
            onReply={(itemId) => {
              const option = saved.command.options.find((item) => item.id === itemId);
              layout?.beginReply({
                key: rowKey,
                text: item.title,
                image: optionImage(option) ?? decisionImage(saved, round),
              });
            }}
            actions={
              inList && layout ? <RequestChatButton iconOnly onClick={() => layout.showInChat(rowKey)} /> : undefined
            }
          />
        </div>
      );
    return (
      <DecisionRow
        {...historyProps}
        key={`answered:${item.id}`}
        title={item.title}
        choice={item.choice && choiceLabel(item.choice)}
        facts={[
          roundNumber ? `Round ${roundNumber}` : undefined,
          'You',
          !toggle && !said && item.summary,
          saved?.review?.pendingMessage,
        ]}
        note={item.summary}
        roundNumber={roundNumber}
        at={item.at}
        round={round}
        ledgerEntry={ledgerEntry}
        image={decisionImage(saved, round)}
      />
    );
  }
  if (entry.kind === 'answered-round')
    return (
      <AnsweredRound key={`answered-round:${entry.item.id}`} round={entry.item} ticket={ticket} {...historyProps} />
    );
  const review = entry.item;
  const controls = {
    ...layout?.draftProps(scopeKey, rowKey, ownReviewKey(review)),
    ...layout?.sendingProps(scopeKey, rowKey),
    collapsed: mode === 'dock' ? layout?.collapsed : false,
    onToggleCollapsed: layout
      ? mode === 'dock'
        ? () => layout.setCollapsed(!layout.collapsed)
        : inList
          ? toggle
          : undefined
      : undefined,
    pendingCount,
    actions:
      inList && layout ? <RequestChatButton iconOnly onClick={() => layout.showInChat(rowKey, true)} /> : undefined,
  };
  return (
    <div id={source} key={rowKey}>
      {review.kind === 'round' ? (
        <RoundCard
          key={`round:${review.round.id}`}
          gameId={gameId}
          round={review.round}
          {...controls}
          creatorId={creatorId}
          taskCommand={review.taskCommand}
          onAnswered={(choice) => onReviewAnswer(review, choice)}
        />
      ) : (
        <PreviewCard
          key={`preview:${review.preview.buildId}`}
          gameId={gameId}
          creatorId={creatorId}
          taskCommand={review.taskCommand}
          preview={review.preview}
          {...controls}
          onAnswered={(choice) => onReviewAnswer(review, choice)}
          {...(review.kind === 'preview'
            ? { roundId: review.round.id, round: review.round.round, media: review.round.media }
            : {})}
        />
      )}
    </div>
  );
}

function historyRound(rounds: readonly Round[], item: TaskHistoryItem, saved?: SessionAnsweredCommand) {
  const linked = rounds.find((round) => round.id === saved?.command.review_round_id);
  if (linked) return linked;
  const candidates = item.decisionId ? rounds.filter((round) => roundAsks(round, item.decisionId!)) : [];
  if (candidates.length === 1) return candidates[0];
  return candidates
    .filter((round) => round.postedAt && round.postedAt <= item.at)
    .sort((a, b) => b.postedAt!.localeCompare(a.postedAt!))[0];
}

function AnsweredRound({
  round,
  ticket,
  ...props
}: { round: Round; ticket: string } & Pick<
  Parameters<typeof DecisionRow>[0],
  'rowKey' | 'expanded' | 'onToggle' | 'inList' | 'cover'
>) {
  const choice =
    round.verdict === 'approved'
      ? 'Looks right'
      : round.verdict === 'needs_work'
        ? 'Needs changes'
        : round.verdict === 'kill'
          ? 'Stopped'
          : undefined;
  const summary =
    round.verdict === 'approved'
      ? 'Approved'
      : round.verdict === 'needs_work' && round.changedPerNotesSha
        ? 'Changed per notes'
        : (choice ?? (round.verdict === 'dismissed' ? 'Dismissed' : 'Superseded'));
  return (
    <DecisionRow
      {...props}
      title={round.question ?? `Task ${ticket}`}
      choice={choice}
      facts={[
        round.round ? `Round ${round.round}` : undefined,
        choice && 'You',
        summary !== choice && summary !== 'Approved' && summary,
      ]}
      at={round.verdictAt ?? round.postedAt}
      image={roundImage(round)}
      round={round}
    />
  );
}
