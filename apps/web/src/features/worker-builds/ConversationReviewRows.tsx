import { Fragment, type ReactNode } from 'react';
import type { GameCommand } from '@ogm/contracts';
import { GlassTaskPast } from '../../components/glass';
import { RoundCard, type Round } from '../../routes/review/RoundReviews';
import { PreviewCard } from '../../routes/review/PreviewReviews';
import type { PreviewChange, TaskHistoryItem } from '../game-menu/taskHistory';
import { reviewAge } from '../game-menu/review-age';
import { choiceLabel } from './decision-choice';
import { HistoryCommandCard } from './HistoryCommandCard';
import type { RecentTicketAnswer } from './review-conversation-target';
import { decisionImage, roundImage, type MessageEntry } from './ticket-thread';
import type { TicketMessage } from './TicketConversationMessages';
import type { SentReview, SessionAnsweredCommand } from './useAnsweredReviews';
import type { WorkerReview } from './useWorkerReviews';
import { decisionIdentity } from './useHistorySending';

type RecentReview = Extract<RecentTicketAnswer, { kind: 'round' | 'preview' }>;
type Entry =
  | MessageEntry
  | { kind: 'command'; at: string; item: GameCommand; hidden: boolean; sending: boolean }
  | { kind: 'review'; at: string; item: WorkerReview }
  | { kind: 'answered'; at: string; item: TaskHistoryItem }
  | { kind: 'recent-answer'; at: string; item: RecentReview }
  | { kind: 'changed-preview'; at: string; item: PreviewChange }
  | { kind: 'answered-round'; at: string; item: Round };

/** An earlier decision, as the approved board draws it (TicketChatHistory.dc.html lines 60 and 62). */
export function DecisionRow({
  title,
  choice,
  facts = [],
  at,
  image,
}: {
  title: string;
  choice?: string;
  facts?: (string | undefined | false)[];
  at?: string;
  image?: string;
}) {
  return (
    <div className="history-part task-screen ogm-board">
      <GlassTaskPast
        question={title}
        verdict={choice}
        when={[...facts, reviewAge(at)].filter(Boolean).join(' · ') || undefined}
        image={image}
      />
    </div>
  );
}

export function ConversationReviewRows({
  entries,
  messages,
  renderMessage,
  rounds,
  sessionAnswers,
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
}: {
  entries: Entry[];
  messages: readonly TicketMessage[];
  renderMessage?(message: TicketMessage): ReactNode;
  rounds: readonly Round[];
  sessionAnswers: readonly SessionAnsweredCommand[];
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
}) {
  const roundOf = (decisionId?: string) =>
    decisionId ? rounds.find((round) => round.decisionIds?.includes(decisionId)) : undefined;
  return entries.map((entry) => {
    if (entry.kind === 'message')
      return <Fragment key={`message:${entry.key}`}>{renderMessage?.(entry.item)}</Fragment>;
    if (entry.kind === 'recent-answer')
      return (
        <DecisionRow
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
          key={`changed-preview:${entry.item.id}`}
          title={`Ticket ${ticket}`}
          choice={choice && choiceLabel(choice)}
          facts={['Changed per notes']}
          at={entry.at}
        />
      );
    }
    if (entry.kind === 'command')
      return (
        <div key={JSON.stringify([scopeKey, ...decisionIdentity(entry.item).slice(0, -1)])} hidden={entry.hidden}>
          <fieldset disabled={entry.sending} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
            <HistoryCommandCard
              command={{ ...entry.item, game_id: gameId, game_title: '' }}
              round={
                (rounds.find(({ id }) => id === entry.item.review_round_id) ?? roundOf(entry.item.decision_id))?.round
              }
              creatorId={creatorId}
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
      const round = roundOf(item.decisionId);
      const said = messages.some(({ decision }) => item.id === `answer:${decision?.id}`);
      // ponytail: "You" is any answer on the creator's side, as the chat bubbles read; the ledger stores no name.
      return (
        <DecisionRow
          key={`answered:${item.id}`}
          title={item.title}
          choice={item.choice && choiceLabel(item.choice)}
          facts={[round?.round ? `Round ${round.round}` : undefined, 'You', !said && item.summary]}
          at={item.at}
          image={item.decisionId ? decisionImage(item.decisionId, sessionAnswers, round) : undefined}
        />
      );
    }
    if (entry.kind === 'answered-round')
      return <AnsweredRound key={`answered-round:${entry.item.id}`} round={entry.item} ticket={ticket} />;
    const review = entry.item;
    return review.kind === 'round' ? (
      <RoundCard
        key={`round:${review.round.id}`}
        gameId={gameId}
        round={review.round}
        creatorId={creatorId}
        onAnswered={(choice) => onReviewAnswer(review, choice)}
      />
    ) : (
      <PreviewCard
        key={`preview:${review.preview.buildId}`}
        gameId={gameId}
        creatorId={creatorId}
        preview={review.preview}
        onAnswered={(choice) => onReviewAnswer(review, choice)}
        {...(review.kind === 'preview' ? { roundId: review.round.id, media: review.round.media } : {})}
      />
    );
  });
}

function AnsweredRound({ round, ticket }: { round: Round; ticket: string }) {
  const choice =
    round.verdict === 'approved'
      ? 'Looks right'
      : round.verdict === 'needs_work'
        ? 'Needs work'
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
      title={round.question ?? `Ticket ${ticket}`}
      choice={choice}
      facts={[
        round.round ? `Round ${round.round}` : undefined,
        choice && 'You',
        summary !== choice && summary !== 'Approved' && summary,
      ]}
      at={round.verdictAt ?? round.postedAt}
      image={roundImage(round)}
    />
  );
}
