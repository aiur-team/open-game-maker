import { useEffect, useId, useRef, useState } from 'react';
import { CommandCard } from '../build-chat/command-card';
import { mediaKindOf, withoutLinks } from '../commands-inbox/review';
import { useSession } from '../../lib/api/session';
import type { CommandReviewCard } from './CommandReviewCard';
import { ReviewInbox } from './ReviewInbox';
import { commandSource, type ReviewCommand } from './review-command';
import type { SentReview } from './useAnsweredReviews';

type ReviewProps = Parameters<typeof CommandReviewCard>[0];
export function HistoryCommandCard({
  command,
  creatorId,
  onSend,
  onAnswered,
}: Omit<ReviewProps, 'onSend'> & {
  onSend(command: ReviewCommand): ReviewProps['onSend'];
}) {
  const id = useId();
  const { data: session } = useSession();
  const [optionId, setOptionId] = useState<string>();
  const mounted = useRef(true);
  const dialogOpen = useRef(false);
  const releaseWarning = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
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
        if (mounted.current && dialogOpen.current && (pending || advancePending))
          releaseWarning.current = () => handlers?.settled?.();
        handlers?.result?.(review, pending, advancePending);
      },
      settled: () => {
        if (releaseWarning.current) return false as const;
        handlers?.settled?.();
      },
    };
  };
  const mediaById = (optionId: string) => {
    const media = command.options.find((option) => option.id === optionId)?.media;
    if (!media || mediaKindOf(media) === 'audio') return undefined;
    const hash = media.url.match(/\/blobs\/sha256\/([0-9a-f]{64})(?:[?#]|$)/u)?.[1];
    if (!hash) return undefined;
    const poster = media.poster?.match(/\/blobs\/sha256\/([0-9a-f]{64})(?:[?#]|$)/u)?.[1];
    return {
      media: {
        id: `sha256:${hash}`,
        width: media.width,
        height: media.height,
        ...(mediaKindOf(media) === 'video' ? { duration_ms: media.duration_ms ?? 0 } : {}),
        ...(poster ? { poster_id: `sha256:${poster}` } : {}),
      },
    };
  };
  return (
    <>
      <CommandCard
        message={{
          id,
          command: {
            decision_id: command.decision_id,
            question: withoutLinks(command.question) || withoutLinks(command.summary ?? command.title) || 'Decision',
            options: command.options.map((option, index) => ({
              id: option.id,
              label: withoutLinks(option.label) || `Option ${String.fromCharCode(65 + index)}`,
              media_id: option.id,
            })),
            recommend: command.recommend,
            blocking: command.blocking,
            status: 'open',
          },
        }}
        mediaById={mediaById}
        onAnswer={(id) => {
          dialogOpen.current = true;
          setOptionId(id);
        }}
      />
      {optionId && (
        <ReviewInbox
          reviews={[]}
          commands={[command]}
          initialCommand={command}
          initialOptionId={optionId}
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
            setOptionId(undefined);
          }}
          onHistoryAnswered={onAnswered}
        />
      )}
    </>
  );
}
