import { sentSummary, type AnswerRow } from './answer-rows';
import { ReviewHistoryRow } from './ReviewCommandCard';
import { choiceLabel, commandChoice, ledgerChoice, ledgerSummary } from './decision-choice';
import { commandSource } from './review-command';
import type { SessionAnsweredCommand } from './useAnsweredReviews';
import { sameDecision } from './useHistorySending';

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
