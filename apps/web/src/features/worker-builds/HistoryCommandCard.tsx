import { useEffect, useRef, useState } from 'react';
import { GlassDecision } from '../../components/glass';
import { withoutLinks } from '../commands-inbox/review';
import { useSession } from '../../lib/api/session';
import type { CommandReviewCard } from './CommandReviewCard';
import { ReviewInbox } from './ReviewInbox';
import { commandSource, type ReviewCommand } from './review-command';
import { optionImage } from './ticket-thread';
import type { SentReview } from './useAnsweredReviews';

type ReviewProps = Parameters<typeof CommandReviewCard>[0];
export function HistoryCommandCard({
  command,
  round,
  creatorId,
  onSend,
  onAnswered,
}: Omit<ReviewProps, 'onSend'> & {
  round?: number;
  onSend(command: ReviewCommand): ReviewProps['onSend'];
}) {
  const { data: session } = useSession();
  const [choice, setChoice] = useState<{ optionId?: string }>();
  const [note, setNote] = useState('');
  const dialogOpen = useRef(false);
  const releaseWarning = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    return () => {
      dialogOpen.current = false;
      releaseWarning.current?.();
      releaseWarning.current = undefined;
    };
  }, []);
  const source = commandSource(command);
  const send = (current: ReviewCommand) => {
    const handlers = onSend(current);
    return {
      start: handlers?.start,
      result: (review: SentReview, pending: boolean, advancePending?: boolean) => {
        if (dialogOpen.current && (pending || advancePending)) releaseWarning.current = () => handlers?.settled?.();
        handlers?.result?.(review, pending, advancePending);
      },
      settled: () => {
        if (releaseWarning.current) return false as const;
        handlers?.settled?.();
      },
    };
  };
  const open = (optionId?: string) => {
    dialogOpen.current = true;
    setChoice({ optionId });
  };
  return (
    <>
      <div className="history-part task-screen ogm-board">
        <GlassDecision
          round={round ? `Round ${round}` : 'Needs you'}
          question={withoutLinks(command.question) || withoutLinks(command.summary ?? command.title) || 'Decision'}
          options={command.options.map((option, index) => ({
            id: option.id,
            label: withoutLinks(option.label) || `Option ${String.fromCharCode(65 + index)}`,
            image: optionImage(option),
          }))}
          selected={choice?.optionId}
          note={{ value: note, maxLength: 2000, onChange: (event) => setNote(event.target.value) }}
          onChoose={open}
          onDictate={() => open()}
        />
      </div>
      {choice && (
        <ReviewInbox
          reviews={[]}
          commands={[command]}
          initialCommand={command}
          initialChoice={{ ...choice, note }}
          creatorId={creatorId}
          answerScope={{
            scope: 'chat',
            context: { gameId: source, ticket: command.ticket ?? undefined, jobId: command.job_id ?? undefined },
            games: 'source' in command ? [] : [source],
            creatorId,
            sessionId: session?.session?.id,
            includeLedger: true,
          }}
          onCommandSend={send}
          onClose={() => {
            dialogOpen.current = false;
            releaseWarning.current?.();
            releaseWarning.current = undefined;
            setChoice(undefined);
          }}
          onHistoryAnswered={onAnswered}
        />
      )}
    </>
  );
}
