import { ReviewHistoryRow } from './ReviewCommandCard';
import {
  choiceLabel,
  commandChoice,
  ledgerChoice,
  ledgerSummary,
  matchesLedger,
  pairLedgerAnswers,
} from './decision-choice';
import { commandSource, type ReviewCommand } from './review-command';
import { reviewTaskSuffix, type WorkerReview } from './useWorkerReviews';
import type { AnsweredCommand, SentReview, SessionAnsweredCommand } from './useAnsweredReviews';
import { decisionIdentity, sameDecision } from './useHistorySending';

type AnswerRow =
  | { kind: 'review'; item: WorkerReview; key: string }
  | { kind: 'command'; item: ReviewCommand; key: string }
  | { kind: 'saved-command'; item: AnsweredCommand; key: string; choice?: string | null }
  | { kind: 'session-command'; item: SessionAnsweredCommand; key: string };

export function buildAnswerRows(
  answeredReviews: WorkerReview[],
  answeredCommands: ReviewCommand[],
  savedCommands: AnsweredCommand[],
  sessionAnsweredCommands: SessionAnsweredCommand[],
): AnswerRow[] {
  const matches = pairLedgerAnswers(
    savedCommands.map(({ review }) => review),
    sessionAnsweredCommands,
  );
  const paired = new Set(matches.values());
  return [
    ...answeredReviews.map((item) => ({ kind: 'review' as const, item, key: `answered-review:${keyOf(item)}` })),
    ...answeredCommands.map((item) => ({ kind: 'command' as const, item, key: commandKey(item) })),
    ...savedCommands
      .filter(
        (item) =>
          !answeredCommands.some((command) => {
            const matched = matches.get(item.review.id)?.command;
            return matched && commandSource(command) === item.gameId && sameDecision(command, matched);
          }),
      )
      .map((item) => ({
        kind: 'saved-command' as const,
        item,
        key: `saved-command:${item.review.id}`,
        choice:
          matches.get(item.review.id)?.review?.choice ??
          (sessionAnsweredCommands.some(
            (answer) =>
              answer.localChoice && commandSource(answer.command) === item.gameId && matchesLedger(item.review, answer),
          )
            ? null
            : undefined),
      })),
    ...sessionAnsweredCommands
      .filter(
        (session) =>
          !answeredCommands.some(
            (answeredCommand) =>
              commandSource(answeredCommand) === commandSource(session.command) &&
              sameDecision(answeredCommand, session.command),
          ) && !paired.has(session),
      )
      .map((item) => ({
        kind: 'session-command' as const,
        item,
        key: `session-${commandKey(item.command)}`,
      })),
  ];
}

export function keyOf(review: WorkerReview): string {
  return `${review.gameId}:${review.kind}:${review.kind === 'round' ? review.round.id : review.preview.buildId}${reviewTaskSuffix(review)}`;
}

/** A task opened before its review had loaded is a plain question. Only this review can show its game. */
export const isReviewOf = (review: WorkerReview, command: ReviewCommand) =>
  review.kind !== 'standalone-preview' &&
  review.gameId === commandSource(command) &&
  review.round.id === command.review_round_id;

export function commandKey(command: ReviewCommand): string {
  return `command:${JSON.stringify([commandSource(command), ...decisionIdentity(command)])}`;
}

export function commandLineageKey(command: ReviewCommand): string {
  return JSON.stringify([commandSource(command), ...decisionIdentity(command).slice(0, -1)]);
}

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
                  ? (entry.item.preview.title ?? `Task ${entry.item.preview.ticket}`)
                  : (entry.item.round.question ?? `Task ${entry.item.round.ticket}`);
        const answer =
          entry.kind === 'saved-command'
            ? ledgerSummary(entry.item.review)
            : entry.kind === 'review'
              ? 'Answered in this session'
              : entry.kind === 'session-command'
                ? sentSummary(entry.item.command, entry.item.review)
                : sentSummary(
                    entry.item,
                    sessionAnsweredCommands.find(
                      ({ command: sent }) =>
                        commandSource(sent) === commandSource(entry.item) && sameDecision(sent, entry.item),
                    )?.review,
                  );
        const sent =
          entry.kind === 'session-command'
            ? entry.item
            : entry.kind === 'command'
              ? sessionAnsweredCommands.find(
                  ({ command }) =>
                    commandSource(command) === commandSource(entry.item) && sameDecision(command, entry.item),
                )
              : undefined;
        const choice =
          entry.kind === 'saved-command'
            ? entry.choice === null
              ? undefined
              : (entry.choice ?? ledgerChoice(entry.item.review))
            : sent?.review?.choice ||
              (sent?.review?.likes.length
                ? commandChoice(sent.command, sent.review.likes, sent.review.likes[0]!)
                : undefined);
        return (
          <ReviewHistoryRow
            key={entry.key}
            title={title}
            summary={answer}
            choice={choice && choiceLabel(choice)}
            onClick={() => onShow(entry)}
          />
        );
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

export function commandIsAnswered(
  command: ReviewCommand,
  answered: ReadonlySet<string>,
  sessionAnswers: readonly SessionAnsweredCommand[],
) {
  return (
    answered.has(commandKey(command)) ||
    sessionAnswers.some(
      ({ command: sent }) => commandSource(sent) === commandSource(command) && sameDecision(sent, command),
    )
  );
}
