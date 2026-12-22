import { GlassButton, GlassTaskSection } from '../../components/glass';
import { apiMediaProps } from '../../lib/api/origin';
import { blobUrl } from '../../lib/blob-url';
import type { useTaskStills } from './useTaskReads';

/** The board's age words: "3 min ago", "1 h ago". */
function age(at: string, now: number) {
  const minutes = Math.floor((now - Date.parse(at)) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
}

/* WorkflowProgress.dc.html "Visual updates": the stills its workers took, newest first. No stills, no section. */
export function VisualUpdates({ data, failed, readAt, retry }: ReturnType<typeof useTaskStills>) {
  if (data && !data.stills.length && !data.pending) return null;
  return (
    <GlassTaskSection label="Visual updates">
      {data?.stills.length ? (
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
                <span>{age(at, readAt)}</span>
                <span>{lane}</span>
              </figcaption>
            </figure>
          ))}
        </div>
      ) : failed ? (
        <div className="ogm-glass-pane pane state-message" role="alert">
          <h4>Couldn’t load visual updates</h4>
          <p>Check your connection and try again.</p>
          <GlassButton size="sm" className="btn sm" onClick={retry}>
            Try again
          </GlassButton>
        </div>
      ) : (
        <div className="ogm-glass-pane pane skeleton" role="status" aria-label="Loading visual updates">
          <i />
          <i />
          <i />
        </div>
      )}
    </GlassTaskSection>
  );
}
