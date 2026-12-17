import type { GameCommand } from '@ogm/contracts';
import { RoundCard, type Round } from '../../routes/review/RoundReviews';
import { PreviewCard } from '../../routes/review/PreviewReviews';
import type { PreviewChange, TaskHistoryItem } from '../game-menu/taskHistory';
import { AnsweredReviewCard } from './AnsweredReviewCard';
import { choiceLabel } from './decision-choice';
import { HistoryCommandCard } from './HistoryCommandCard';
import type { RecentTicketAnswer } from './review-conversation-target';
import type { SentReview } from './useAnsweredReviews';
import type { WorkerReview } from './useWorkerReviews';
import { decisionIdentity } from './useHistorySending';

type RecentReview = Extract<RecentTicketAnswer, { kind: 'round' | 'preview' }>;
type Entry =
  | { kind: 'command'; at: string; item: GameCommand; hidden: boolean; sending: boolean }
  | { kind: 'review'; at: string; item: WorkerReview }
  | { kind: 'answered'; at: string; item: TaskHistoryItem }
  | { kind: 'recent-answer'; at: string; item: RecentReview }
  | { kind: 'changed-preview'; at: string; item: PreviewChange }
  | { kind: 'answered-round'; at: string; item: Round };

export function ConversationReviewRows({
  entries,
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
  return entries.map((entry) => {
    if (entry.kind === 'recent-answer')
      return (
        <AnsweredReviewCard
          key={`recent:${entry.item.kind}:${entry.item.id}`}
          title={entry.item.title}
          choice={choiceLabel(entry.item.choice)}
          summary=""
        />
      );
    if (entry.kind === 'changed-preview') {
      const choice =
        recentReview?.kind === 'preview' && recentReview.id === entry.item.id
          ? recentReview.choice
          : savedPreviews.find((answer) => answer.id === entry.item.id)?.choice;
      return (
        <AnsweredReviewCard
          key={`changed-preview:${entry.item.id}`}
          title={`Ticket ${ticket}`}
          choice={choice && choiceLabel(choice)}
          summary="Changed per notes"
        />
      );
    }
    if (entry.kind === 'command')
      return (
        <div key={JSON.stringify([scopeKey, ...decisionIdentity(entry.item).slice(0, -1)])} hidden={entry.hidden}>
          <fieldset disabled={entry.sending} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
            <HistoryCommandCard
              command={{ ...entry.item, game_id: gameId, game_title: '' }}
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
    if (entry.kind === 'answered')
      return (
        <AnsweredReviewCard
          key={`answered:${entry.item.id}`}
          title={entry.item.title}
          choice={entry.item.choice && choiceLabel(entry.item.choice)}
          summary={entry.item.summary}
        />
      );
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
  return <AnsweredReviewCard title={round.question ?? `Ticket ${ticket}`} choice={choice} summary={summary} />;
}
