import { DecisionRow } from './ConversationReviewRows';
import { HistoryCommandCard } from './HistoryCommandCard';
import { choiceLabel } from './decision-choice';
import { commandReviewKey } from './review-row-key';
import { commandCardDraft } from './command-card-adapter';
import { reviewOutcome } from './review-card-model';
import { decisionImage, optionImage } from './ticket-thread';
import { useReviewLayout } from './TicketReviewLayout';
import type { SessionAnsweredCommand } from './useAnsweredReviews';

/** A delivered core review retains the same source row, choices and reply target as its local answer. */
export function CoreAnswerRow({ answer, creatorId }: { answer: SessionAnsweredCommand; creatorId?: string }) {
  const { command, review, at } = answer;
  const layout = useReviewLayout();
  const rowKey = commandReviewKey(command);
  const image = decisionImage(answer, undefined);
  const outcome = review && reviewOutcome(commandCardDraft(review));
  const choice =
    outcome === 'changes'
      ? 'Needs changes'
      : outcome === 'down'
        ? 'Thumbs down'
        : review?.choice && choiceLabel(review.choice);
  const toggle = layout
    ? () => layout.setExpandedPast((current) => (current === rowKey ? undefined : rowKey))
    : undefined;
  if (layout?.expandedPast === rowKey && review)
    return (
      <div id={layout.sourceId(rowKey)}>
        <HistoryCommandCard
          command={command}
          answer={review}
          creatorId={creatorId}
          readOnly
          onAnswered={() => {}}
          onSend={() => undefined}
          onToggleCollapsed={toggle}
          onReply={(itemId) =>
            layout.beginReply({
              key: rowKey,
              text: command.question,
              image: optionImage(command.options.find(({ id }) => id === itemId)) ?? image,
            })
          }
        />
      </div>
    );
  return (
    <DecisionRow
      rowKey={rowKey}
      title={command.question}
      choice={choice}
      facts={['You', review?.notes]}
      at={at}
      image={image}
      onToggle={toggle}
    />
  );
}
