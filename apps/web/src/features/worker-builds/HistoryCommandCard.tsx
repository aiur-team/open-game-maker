import { ReviewCommandCard } from './ReviewCommandCard';
import { ReviewCard } from './ReviewCard';
import { hasReviewMedia, hasUnsupportedCorePlayable, type ReviewCommand } from './review-command';
import { commandCardItems } from './command-card-adapter';
import { MissingMediaStatus, useMissingMedia } from './MissingMedia';
import { commandMediaPath } from './task-media-path';

type ReviewProps = Parameters<typeof ReviewCommandCard>[0];

/** Shared card, with the history bookkeeping callbacks bound to this command. */
export function HistoryCommandCard({
  command,
  onSend,
  ...props
}: Omit<ReviewProps, 'onSend'> & {
  onSend(command: ReviewCommand): ReviewProps['onSend'];
}) {
  const unsupported = hasUnsupportedCorePlayable(command);
  const missing = !hasReviewMedia(command) && !unsupported && !props.readOnly;
  const path = commandMediaPath(command);
  const media = useMissingMedia(missing ? [path] : []);
  if (unsupported || missing)
    return (
      <ReviewCard
        title={command.question || command.title}
        round={props.round}
        items={commandCardItems(command)}
        collapsed={props.collapsed}
        onToggleCollapsed={props.onToggleCollapsed}
        pendingCount={props.pendingCount}
        actions={props.actions}
      >
        {unsupported ? (
          <p role="alert">The playable preview is unavailable.</p>
        ) : (
          <MissingMediaStatus status={media.statuses[path]} onRetry={() => media.retry(path)} />
        )}
      </ReviewCard>
    );
  return <ReviewCommandCard {...props} command={command} onSend={onSend(command)} />;
}
