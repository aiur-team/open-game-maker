import { apiMediaProps } from '../../lib/api/origin';
import { blobUrl } from '../../lib/blob-url';

// One ticket of a game, running or closed, as the API's ticket detail describes it (#873, aiur-team/aiur#8043).
export type TicketDetailView = {
  ticket: string;
  title: string;
  status: string;
  phase: string | null;
  running: boolean;
  activity: string | null;
  summary: string | null;
  issueUrl: string | null;
  pr: { number: number; url: string; state: string; ci: string | null } | null;
  media: {
    id: string;
    kind: 'image' | 'video' | 'audio';
    blobId: string;
    caption: string | null;
    capturedAt?: string | null;
  }[];
  mediaPending: number;
  timeline: { at: string; kind: string; label: string | null; quote: string | null }[];
  /** The ticket's scope and acceptance from OGM's own job plan, sent while aiur is off (#3661). */
  plan?: { included: string[]; excluded: string[]; acceptance: string[] };
};

/** The files captured on the task itself, separate from its review rounds. */
export function TicketMedia({ media }: { media: TicketDetailView['media'] }) {
  if (media.length === 0) return null;
  return (
    <ul className="ticket-detail-media">
      {media.map((item) => (
        <li key={item.id} className={`ticket-detail-${item.kind}`}>
          <figure>
            {item.kind === 'image' && (
              <img {...apiMediaProps(blobUrl(item.blobId))} alt={item.caption ?? ''} loading="lazy" />
            )}
            {item.kind === 'video' && (
              <video
                {...apiMediaProps(blobUrl(item.blobId))}
                controls
                playsInline
                muted
                preload="metadata"
                aria-label={item.caption ?? undefined}
              />
            )}
            {item.kind === 'audio' && (
              <audio
                {...apiMediaProps(blobUrl(item.blobId))}
                controls
                preload="metadata"
                aria-label={item.caption ?? undefined}
              />
            )}
            {item.caption && <figcaption>{item.caption}</figcaption>}
          </figure>
        </li>
      ))}
    </ul>
  );
}
