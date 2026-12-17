import { CommandReviewCard } from './CommandReviewCard';
import { MissingMedia } from './MissingMedia';
import { commandPath, hasReviewMedia, hasUnsupportedCorePlayable } from './review-command';

export function HistoryCommandCard(props: Parameters<typeof CommandReviewCard>[0]) {
  const { command } = props;
  const unsupported = hasUnsupportedCorePlayable(command);
  if (!unsupported && hasReviewMedia(command)) return <CommandReviewCard {...props} />;
  return (
    <section className="review-deck" aria-label={command.summary ?? command.title} data-decision-pending="">
      <p>{command.question}</p>
      {unsupported ? (
        <p role="alert">The playable preview is unavailable.</p>
      ) : (
        <MissingMedia path={commandPath(command, `/${encodeURIComponent(command.decision_id)}/missing-media`)} />
      )}
    </section>
  );
}
