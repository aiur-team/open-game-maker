import { useQuery } from '@tanstack/react-query';
import { Icon } from '../../components/Icon';
import { api } from '../../lib/api/client';
import { apiMediaProps } from '../../lib/api/origin';
import { blobUrl } from '../../lib/blob-url';
import { TicketScenes } from './TicketScenes';
import '../build-chat/conversation-modal.css';
import './review-sheet.css';
import { GlassDialog, GlassOrb, GlassPlayButton, GlassTag } from '../../components/glass';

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

const STATUS: Record<string, string> = {
  queued: 'Queued',
  working: 'Working',
  ci_wait: 'Waiting for checks',
  waiting_on_creator: 'Needs review',
  human_review: 'In review',
  rework: 'Reworking',
  blocked: 'Blocked',
  error: 'Stopped',
  done: 'Done',
  unknown: 'Status unknown',
};
const CI: Record<string, string> = { passed: 'Checks passed', failed: 'Checks failed', pending: 'Checks running' };
const EVENT: Record<string, string> = {
  round_started: 'Round started',
  pr_opened: 'Build opened',
  ci: 'Checks',
  handoff: 'Ready for review',
  creator_verdict: 'Your verdict',
  rework: 'Rework',
  pr_merged: 'Merged',
  claim_released: 'Paused',
  error: 'Stopped',
  closed: 'Closed',
};

const words = (value: string) => value.replaceAll('_', ' ').replace(/^./, (first) => first.toUpperCase());
export const statusText = (status: string) => STATUS[status] ?? words(status);
const when = (at: string) =>
  new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function TicketDetail({
  gameId,
  ticket,
  title,
  creatorId,
  onConversation,
  onClose,
}: {
  gameId: string;
  ticket: string;
  title: string;
  creatorId?: string;
  onConversation?(): void;
  onClose(): void;
}) {
  const detail = useQuery({
    queryKey: ['ticket-detail', creatorId, gameId, ticket],
    queryFn: () =>
      api<TicketDetailView>(`/games/${encodeURIComponent(gameId)}/tickets/${encodeURIComponent(ticket)}/detail`),
    // A running ticket keeps producing stills and rounds, and media still copying arrives on a later read; a closed
    // ticket with all its media in place does not change.
    refetchInterval: ({ state }) => (state.data?.running ? 30_000 : state.data?.mediaPending ? 5_000 : false),
    retry: false,
  });
  const data = detail.data;
  return (
    <GlassDialog
      title={data?.title ?? title}
      className="conversation-dialog ticket-detail-dialog"
      backdropClassName="job-conversation-backdrop"
      onClose={onClose}
    >
      <GlassOrb size="sm" className="worker-dialog-close" aria-label="Close" onClick={onClose}>
        <Icon name="close" />
      </GlassOrb>
      <div className="ticket-detail-body">
        {detail.isLoading && <p>Loading…</p>}
        {detail.isError && <p role="alert">Could not load this ticket.</p>}
        {data && (
          <>
            <p className="ticket-detail-chips">
              <GlassTag>{statusText(data.status)}</GlassTag>
              {data.phase && <GlassTag>{words(data.phase)}</GlassTag>}
              {data.pr && (
                <a href={data.pr.url} target="_blank" rel="noreferrer">
                  #{data.pr.number} {words(data.pr.state)}
                </a>
              )}
              {data.pr?.ci && <GlassTag>{CI[data.pr.ci] ?? words(data.pr.ci)}</GlassTag>}
              {data.issueUrl && (
                <a href={data.issueUrl} target="_blank" rel="noreferrer" aria-label="Ticket">
                  <Icon name="link" />
                </a>
              )}
              <GlassPlayButton to={`/g/${encodeURIComponent(gameId)}`} size="sm" />
              {onConversation && (
                <GlassOrb size="sm" aria-label="Conversation" onClick={onConversation}>
                  <Icon name="decisions" />
                </GlassOrb>
              )}
            </p>
            <TicketScenes gameId={gameId} ticket={ticket} />
            {data.summary && <p className="ticket-detail-summary">{data.summary}</p>}
            {data.running && data.activity && <p className="ticket-detail-activity">{data.activity}</p>}
            <TicketMedia media={data.media} />
            {data.timeline.length > 0 && (
              <ol className="ticket-detail-timeline">
                {[...data.timeline].reverse().map((entry, index) => (
                  <li key={`${entry.at}:${index}`}>
                    <time dateTime={entry.at}>{when(entry.at)}</time>
                    <span>{entry.label ?? EVENT[entry.kind] ?? words(entry.kind)}</span>
                    {entry.quote && <blockquote>{entry.quote}</blockquote>}
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
      </div>
    </GlassDialog>
  );
}

/** The files captured on the ticket itself, separate from its review rounds. */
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
