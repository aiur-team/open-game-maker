import { GlassButton, GlassTaskSection } from '../../components/glass';
import { apiMediaProps } from '../../lib/api/origin';
import { blobUrl } from '../../lib/blob-url';
import type { TicketDetailView } from './TicketDetail';
import type { useTaskStills } from './useTaskReads';

/** The board's age words: "3 min ago", "1 h ago". */
function age(at: string, readAt: number) {
  const minutes = Math.floor(((readAt || Date.now()) - Date.parse(at)) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
}

const time = (at: string) => Date.parse(at) || 0;

type Media = TicketDetailView['media'][number];

function UpdateMedia({ kind, blobId, name }: { kind: Media['kind']; blobId: string; name?: string }) {
  const source = apiMediaProps(blobUrl(blobId));
  if (kind === 'audio') return <audio {...source} controls preload="metadata" aria-label={name} />;
  if (kind === 'video')
    return <video className="sample" {...source} controls playsInline muted preload="metadata" aria-label={name} />;
  return <img className="sample" {...source} alt={name ?? ''} loading="lazy" />;
}

/* WorkflowProgress.dc.html "Visual updates": the stills its workers took and the files they saved on the task, newest
   first. Nothing to show, no section. */
export function VisualUpdates({
  data,
  failed,
  readAt,
  retry,
  media = [],
}: ReturnType<typeof useTaskStills> & { media?: readonly Media[] }) {
  const stills = data?.stills ?? [];
  const updates = [
    ...stills.map(({ lane, ...still }) => ({ ...still, kind: 'image' as const, name: `${lane} still`, label: lane })),
    ...media.map(({ caption, capturedAt, ...file }) => ({
      ...file,
      at: capturedAt ?? '',
      name: caption ?? undefined,
      label: caption,
    })),
  ]
    .sort((a, b) => time(b.at) - time(a.at))
    // A file that was saved again is still one picture.
    .filter(({ blobId }, index, all) => all.findIndex((other) => other.blobId === blobId) === index);
  if (data && !data.pending && !updates.length) return null;
  return (
    <GlassTaskSection label="Visual updates">
      {updates.length > 0 && (
        <div className="feed-grid">
          {updates.map(({ id, at, kind, blobId, name, label }) => (
            <figure key={id}>
              <UpdateMedia kind={kind} blobId={blobId} name={name} />
              <figcaption>
                {time(at) > 0 && (
                  <>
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
                  </>
                )}
                {label && <span className="lane">{label}</span>}
              </figcaption>
            </figure>
          ))}
        </div>
      )}
      {failed && !stills.length ? (
        <div className="ogm-glass-pane pane state-message" role="alert">
          <h4>Couldn’t load visual updates</h4>
          <p>Check your connection and try again.</p>
          <GlassButton size="sm" className="btn sm" onClick={retry}>
            Try again
          </GlassButton>
        </div>
      ) : (
        !updates.length && (
          <div className="ogm-glass-pane pane skeleton" role="status" aria-label="Loading visual updates">
            <i />
            <i />
            <i />
          </div>
        )
      )}
    </GlassTaskSection>
  );
}
