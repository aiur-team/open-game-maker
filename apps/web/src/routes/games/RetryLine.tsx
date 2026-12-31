import { GlassButton } from '../../components/glass';
import { STUDIO_AWAY } from '../../lib/api/client';

export function RetryLine({
  message = 'Couldn’t refresh the library.',
  onRetry,
}: {
  message?: string;
  onRetry(): void;
}) {
  return (
    <p className="games-retry" role="alert">
      {message}{' '}
      <GlassButton size="sm" onClick={onRetry}>
        Try again
      </GlassButton>
    </p>
  );
}

/** Shown while the studio does not answer, or when only the list of delisted games failed. */
export function EditingRetry({
  editingAway,
  directoryFailed,
  retryDirectory,
  queries,
}: {
  editingAway: boolean;
  directoryFailed: boolean;
  retryDirectory(): Promise<unknown>;
  queries: { refetch(): Promise<unknown> }[];
}) {
  if (!editingAway && !directoryFailed) return null;
  return (
    <RetryLine
      message={editingAway ? STUDIO_AWAY : 'Couldn’t refresh delisted games.'}
      onRetry={() => {
        if (directoryFailed) void retryDirectory();
        if (editingAway) for (const query of queries) void query.refetch();
      }}
    />
  );
}
