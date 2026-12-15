import { AnsweredReviewCard } from './AnsweredReviewCard';
import { commandSource, type ReviewCommand } from './review-command';
import type { WorkerReview } from './useWorkerReviews';
import type { AnsweredCommand, SentReview, SessionAnsweredCommand } from './useAnsweredReviews';

type AnswerRow =
  | { kind: 'review'; item: WorkerReview; key: string }
  | { kind: 'command'; item: ReviewCommand; key: string }
  | { kind: 'saved-command'; item: AnsweredCommand; key: string }
  | { kind: 'session-command'; item: SessionAnsweredCommand; key: string };

export function ReviewInboxAnswers({
  answerRows,
  sessionAnsweredCommands,
  onShow,
}: {
  answerRows: AnswerRow[];
  sessionAnsweredCommands: SessionAnsweredCommand[];
  onShow(entry: AnswerRow): void;
}) {
  return answerRows.length ? (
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
        return <AnsweredReviewCard key={entry.key} title={title} summary={answer} onClick={() => onShow(entry)} />;
      })}
    </section>
  ) : null;
}

// The answer the deck just sent, in the ledger's words: what a core Command keeps, since only games have a ledger.
export function sentSummary(command: ReviewCommand, review: SentReview | undefined): string {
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
