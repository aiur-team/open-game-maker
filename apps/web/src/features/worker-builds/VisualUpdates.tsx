import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';

import { GlassButton } from '../../components/glass';
import { api } from '../../lib/api/client';
import { apiMediaProps } from '../../lib/api/origin';
import { blobUrl } from '../../lib/blob-url';

type Stills = { stills: { id: string; at: string; lane: string; blobId: string }[]; pending: number };

/** The board's age words: "3 min ago", "1 h ago". */
function age(at: string, now: number) {
  const minutes = Math.floor((now - Date.parse(at)) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
}

/* WorkflowProgress.dc.html `.ticket-section` "Visual updates": the stills its workers took, newest first. */
export function VisualUpdates({ path, scope }: { path: string; scope: readonly unknown[] }) {
  const viewId = useId();
  const feed = useQuery({
    queryKey: ['ticket-workflow-stills', ...scope, viewId],
    queryFn: ({ signal }) => api<Stills>(path, { signal }),
    staleTime: 0,
    retry: false,
    refetchOnMount: 'always',
    // A still being copied arrives on a later read.
    refetchInterval: ({ state }) => (state.data?.pending ? 5_000 : 30_000),
  });
  const data = feed.isFetchedAfterMount && feed.isSuccess ? feed.data : undefined;
  const loading = !feed.isFetchedAfterMount || (data?.stills.length === 0 && data.pending > 0);
  return (
    <section className="ticket-section" aria-label="Visual updates">
      <h3 className="section-title">Visual updates</h3>
      {loading && (
        <div className="ogm-glass-pane pane skeleton" role="status" aria-label="Loading visual updates">
          <i />
          <i />
          <i />
        </div>
      )}
      {feed.isFetchedAfterMount && feed.isError && (
        <div className="ogm-glass-pane pane state-message" role="alert">
          <h4>Couldn’t load visual updates</h4>
          <p>Check your connection and try again.</p>
          <GlassButton size="sm" className="btn sm" onClick={() => void feed.refetch()}>
            Try again
          </GlassButton>
        </div>
      )}
      {!loading && data?.stills.length === 0 && (
        <div className="ogm-glass-pane pane state-message">
          <h4>No visual updates yet</h4>
          <p>Stills from this request will appear here.</p>
        </div>
      )}
      {data && data.stills.length > 0 && (
        <div className="feed-grid">
          {data.stills.map(({ id, at, lane, blobId }) => (
            <figure key={id}>
              <img className="sample" {...apiMediaProps(blobUrl(blobId))} alt={`${lane} still`} loading="lazy" />
              <figcaption>
                <b>
                  <time dateTime={at} title={new Date(at).toLocaleString()}>
                    {new Date(at).toLocaleTimeString(undefined, {
                      hour: '2-digit',
                      minute: '2-digit',
                      hourCycle: 'h23',
                    })}
                  </time>
                </b>
                {/* Each read refreshes the age. */}
                <span>{age(at, feed.dataUpdatedAt)}</span>
                <span>{lane}</span>
              </figcaption>
            </figure>
          ))}
        </div>
      )}
    </section>
  );
}
