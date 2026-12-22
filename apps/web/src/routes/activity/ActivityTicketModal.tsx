import { useQuery } from '@tanstack/react-query';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { GlassOrb, GlassProgress, GlassWorkCard } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { TicketConversation, type ConversationTarget } from '../../features/worker-builds/TicketConversation';
import type { TicketDetailView } from '../../features/worker-builds/TicketDetail';
import { TicketWorkflow } from '../../features/worker-builds/TicketWorkflow';
import { api } from '../../lib/api/client';
import type { BuildOrderDocument } from '../../../vendor/aiur-build-order/src/index.js';
import { activityWave, relatedEntries } from './activity-order';
import { ActivityStatus, rowTurns, statusTone, type ActivityEntry } from './ActivityViews';
import './activity-ticket-modal.css';

export type { ConversationTarget };

/** Activity's ticket conversation, with its artifacts; on desktop it opens as the ticket modal. */
export function ActivityTicketChat({
  activity,
  ...props
}: ComponentProps<typeof TicketConversation> & {
  activity?: { entries: ActivityEntry[]; order?: BuildOrderDocument };
}) {
  const modal =
    activity && activityTicketModal(props.ticket, activity.entries, activity.order, props.onClose, props.creatorId);
  return <TicketConversation {...props} showArtifacts modal={modal} />;
}

/**
 * The desktop Activity ticket modal (Activity.dc.html lines 151-179 and 258-290, approved as
 * w2-20b2-activity-desktop-ticket-after): a header with the ticket's still, number, title, state, progress, wave and
 * estimate and its icon actions, then a side column with progress and what it waits on and unblocks, beside the chat.
 */
export function activityTicketModal(
  target: ConversationTarget,
  entries: ActivityEntry[],
  order: BuildOrderDocument | undefined,
  onClose: () => void,
  creatorId?: string,
): ((titleId: string) => ReactNode) | undefined {
  if ('source' in target) return undefined;
  const entry: ActivityEntry = entries.find(
    (item) => item.gameId === target.gameId && item.ticket === target.ticket,
  ) ?? { key: `${target.gameId}:${target.ticket}`, ...target, bucket: 'next', status: '', open() {} };
  return (titleId) => (
    <>
      <ActivityTicketHeader
        entry={entry}
        wave={activityWave(order, entry)}
        titleId={titleId}
        creatorId={creatorId}
        onClose={onClose}
      />
      <ActivityTicketSide
        entry={entry}
        after={relatedEntries(order, entry, entries, 'after')}
        unblocks={relatedEntries(order, entry, entries, 'unblocks')}
        workflow={<TicketWorkflow gameId={target.gameId} ticket={target.ticket} creatorId={creatorId} activity />}
      />
    </>
  );
}

function ActivityTicketHeader({
  entry,
  wave,
  titleId,
  creatorId,
  onClose,
}: {
  entry: ActivityEntry;
  wave?: number;
  titleId: string;
  creatorId?: string;
  onClose(): void;
}) {
  // The list's own detail read (same key), so a ticket it already loaded needs no second request.
  const detail = useQuery({
    queryKey: ['activity-ticket-detail', creatorId, entry.gameId, entry.ticket],
    enabled: Boolean(creatorId && entry.ticket),
    queryFn: () =>
      api<TicketDetailView>(
        `/games/${encodeURIComponent(entry.gameId)}/tickets/${encodeURIComponent(entry.ticket ?? '')}/detail?activity=1`,
      ),
    staleTime: 30_000,
    retry: false,
  });
  const pr = detail.isError ? undefined : detail.data?.pr;
  const [copied, setCopied] = useState('');
  const issueUrl = entry.issueUrl && /^https?:\/\//iu.test(entry.issueUrl) ? entry.issueUrl : undefined;
  const copyLink = () => {
    const link = `${window.location.origin}/all/activity?ticket=${encodeURIComponent(`${entry.gameId}#${entry.ticket}`)}`;
    void navigator.clipboard?.writeText(link).then(
      () => setCopied('Link copied'),
      () => setCopied('Copy failed'),
    );
  };
  return (
    <header className="activity-ticket-head">
      <GlassWorkCard
        title={entry.title}
        variant="thumbnail"
        image={entry.image}
        fallbackKey={entry.ticket ?? entry.key}
        className="activity-ticket-thumb"
      />
      <div className="activity-ticket-title">
        <h2 id={titleId}>
          {entry.ticket && <span>#{entry.ticket}</span>}
          {entry.title}
        </h2>
        {entry.status && (
          <div className="activity-ticket-meta">
            <ActivityStatus entry={entry} />
            {entry.percent != null && (
              <span className="activity-number" data-tone={statusTone(entry)}>
                {Math.round(entry.percent)}%
              </span>
            )}
            {wave != null && <span>Wave {wave}</span>}
            {entry.estimate != null && <span>~{entry.estimate} h</span>}
          </div>
        )}
      </div>
      <div className="activity-ticket-actions">
        {issueUrl && (
          <a className="ogm-glass-orb ogm-tone-glass ogm-size-md" href={issueUrl} aria-label="Open the issue">
            <Icon name="github" />
          </a>
        )}
        {pr && /^https?:\/\//iu.test(pr.url) && (
          <a className="activity-ticket-pr" href={pr.url} aria-label={`Pull request ${pr.number}`}>
            <Icon name="pullRequest" />#{pr.number}
          </a>
        )}
        {entry.ticket && (
          <GlassOrb aria-label="Copy link" onClick={copyLink}>
            <Icon name="link" />
          </GlassOrb>
        )}
        <GlassOrb aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </GlassOrb>
        <span className="activity-ticket-announce" role="status">
          {copied}
        </span>
      </div>
    </header>
  );
}

function ActivityTicketSide({
  entry,
  after,
  unblocks,
  workflow,
}: {
  entry: ActivityEntry;
  after: ActivityEntry[];
  unblocks: ActivityEntry[];
  /** The ticket's own stages and timeline, where the board lists its work phases (line 274). */
  workflow: ReactNode;
}) {
  const related = (label: string, items: ActivityEntry[]) => {
    const turns = rowTurns(items);
    return (
      items.length > 0 && (
        <section className="activity-group" aria-label={label}>
          <h3 className="activity-caption">{label}</h3>
          {items.map((item, index) => (
            <GlassWorkCard
              key={item.key}
              compact
              title={item.title}
              image={item.image}
              fallbackKey={item.ticket ?? item.key}
              fallbackTurned={turns[index]}
              variant="activity"
              status={<ActivityStatus entry={item} />}
              onSelect={item.open}
            />
          ))}
        </section>
      )
    );
  };
  return (
    <aside className="activity-ticket-side" aria-label="Ticket progress">
      {entry.percent != null && (
        <GlassProgress
          value={entry.percent}
          label={`${entry.title} progress`}
          tone={entry.bucket === 'you' ? 'you' : entry.status === 'Done' ? 'done' : 'work'}
        />
      )}
      {workflow}
      {related('Waits on', after)}
      {related('Unblocks', unblocks)}
    </aside>
  );
}
