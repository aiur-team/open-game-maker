import { useEffect, useRef, type ComponentProps } from 'react';
import { ReviewHistoryRow, ReviewCommandCard } from './ReviewCommandCard';
import { commandSource } from './review-command';
import type { SessionAnsweredCommand } from './useAnsweredReviews';
import { historySendScope, sameDecision, useHistorySending } from './useHistorySending';

export function InboxCommand({
  sessionId,
  onSendStart,
  onSend,
  keepCurrent,
  onRecoveredAnswer,
  ...props
}: ComponentProps<typeof ReviewCommandCard> & {
  sessionId?: string;
  keepCurrent?: boolean;
  onSendStart(): void;
  onRecoveredAnswer?(answer: SessionAnsweredCommand): void;
}) {
  const { command, creatorId } = props;
  const scope = historySendScope(creatorId, sessionId, commandSource(command), command.ticket, command.job_id);
  const { sending, answers, retain, release, complete } = useHistorySending(scope);
  const releaseDeferred = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => releaseDeferred.current?.(), []);
  const answer = answers.find((item) => sameDecision(item.command, command));
  const observed = useRef<SessionAnsweredCommand | undefined>(undefined);
  useEffect(() => {
    if (answer && !keepCurrent && observed.current !== answer) {
      observed.current = answer;
      onRecoveredAnswer?.(answer);
    }
  }, [answer, keepCurrent, onRecoveredAnswer]);
  if (answer && !keepCurrent)
    return (
      <ReviewHistoryRow title={command.question} choice={answer.review?.choice} summary={answer.review?.notes ?? ''} />
    );
  return (
    <fieldset
      disabled={sending.some((item) => sameDecision(item, command))}
      style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}
    >
      <ReviewCommandCard
        {...props}
        onSend={{
          start: (review) => {
            onSendStart();
            onSend?.start?.(review);
            retain(command);
          },
          result: (review, pending, advancePending) => {
            complete({ command, review, ...(pending ? { localChoice: true, awaitingLedger: true } : {}) });
            onSend?.result?.(review, pending, advancePending);
          },
          settled: () => {
            if (onSend?.settled?.() === false) releaseDeferred.current = () => release(command);
            else release(command);
          },
        }}
      />
    </fieldset>
  );
}
