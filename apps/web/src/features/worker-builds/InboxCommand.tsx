import type { ComponentProps } from 'react';
import { AnsweredReviewCard } from './AnsweredReviewCard';
import { CommandReviewCard } from './CommandReviewCard';
import { commandSource } from './review-command';
import { historySendScope, sameDecision, useHistorySending } from './useHistorySending';

export function InboxCommand({
  sessionId,
  onSendStart,
  ...props
}: Omit<ComponentProps<typeof CommandReviewCard>, 'onSend'> & { sessionId?: string; onSendStart(): void }) {
  const { command, creatorId } = props;
  const scope = historySendScope(creatorId, sessionId, commandSource(command), command.ticket, command.job_id);
  const { sending, answers, retain, release, complete } = useHistorySending(scope);
  const answer = answers.find((item) => sameDecision(item.command, command));
  if (answer)
    return (
      <AnsweredReviewCard
        title={command.question}
        choice={answer.review?.choice}
        summary={answer.review?.notes ?? ''}
      />
    );
  return (
    <fieldset
      disabled={sending.some((item) => sameDecision(item, command))}
      style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}
    >
      <CommandReviewCard
        {...props}
        onSend={{
          start: () => {
            onSendStart();
            retain(command);
          },
          result: (review, pending) =>
            complete({ command, review, ...(pending ? { localChoice: true, awaitingLedger: true } : {}) }),
          settled: () => release(command),
        }}
      />
    </fieldset>
  );
}
