import { Link } from 'react-router';
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  GlassButton,
  GlassPane,
  GlassProgress,
  GlassRow,
  GlassSegmented,
  GlassStatus,
  GlassTag,
  GlassWorkCard,
} from '../../components/glass';
import { Icon } from '../../components/Icon';
import type { BuildOrderDocument } from '../../../vendor/aiur-build-order/src/index.js';
import type { Bucket } from './useActivityGames';
import { relatedEntries } from './activity-order';

export type ActivityEntry = {
  key: string;
  gameId: string;
  gameTitle?: string;
  ticket?: string;
  title: string;
  bucket: Bucket | 'closed';
  status: string;
  percent?: number | null;
  image?: string;
  note?: string | null;
  issueUrl?: string | null;
  start?: number;
  end?: number;
  canPlay?: boolean;
  review?: () => void;
  open(): void;
};

export function statusTone(entry: ActivityEntry) {
  if (entry.status === 'Stopped' || entry.status === 'Failed') return 'fail';
  if (entry.bucket === 'closed') return entry.status === 'Done' ? 'done' : 'wait';
  return entry.bucket === 'next' ? 'wait' : entry.bucket;
}

const wideViewport = '(min-width: 1000px)';
const isActivityDesktop = () => window.matchMedia?.(wideViewport).matches ?? false;
const watchDesktop = (onChange: () => void) => {
  const media = window.matchMedia?.(wideViewport);
  media?.addEventListener?.('change', onChange);
  return () => media?.removeEventListener?.('change', onChange);
};

export function useActivityDesktop() {
  return useSyncExternalStore(watchDesktop, isActivityDesktop, () => false);
}

function ActivityStatus({ entry }: { entry: ActivityEntry }) {
  return <GlassStatus tone={statusTone(entry)}>{entry.bucket === 'you' ? 'Waiting on you' : entry.status}</GlassStatus>;
}

function ActivityPlay({ entry }: { entry: ActivityEntry }) {
  if (!entry.canPlay) return null;
  return (
    <Link
      className="ogm-glass-button ogm-tone-go ogm-size-sm"
      to={`/g/${encodeURIComponent(entry.gameId)}`}
      aria-label={`Play ${entry.title}`}
    >
      Play
    </Link>
  );
}

const groups = [
  ['you', 'Needs you'],
  ['work', 'Working'],
  ['next', 'Next'],
  ['closed', 'Done today'],
] as const;
const boardPages = [
  { value: '0', ariaLabel: 'Needs you and Working', label: null },
  { value: '1', ariaLabel: 'Next and Completed', label: null },
];

export function ActivityWorkViews({
  entries,
  title,
  board,
  order,
  desktop,
  selection,
  onSelection,
}: {
  entries: ActivityEntry[];
  title: string;
  board: boolean;
  order?: BuildOrderDocument;
  desktop: boolean;
  selection: string | undefined;
  onSelection: (key: string) => void;
}) {
  const [pageChoice, setPageChoice] = useState<{ selection: string | undefined; page: number }>();
  const progress = order?.progress.status === 'known' ? order.progress : undefined;
  const working = progress?.by_status?.running ?? entries.filter((entry) => entry.bucket === 'work').length;
  const done = progress?.done ?? entries.filter((entry) => entry.status === 'Done').length;
  const total = progress?.total ?? entries.length;
  const percent = Math.round(progress?.percent ?? (total > 0 ? (done / total) * 100 : 0));
  const blocked = new Set(
    order?.tickets
      .filter((ticket) =>
        ticket.edges.some(
          (edge) =>
            edge.kind === 'depends_on' &&
            edge.from === ticket.id &&
            (edge.state === 'blocking' || edge.state === 'terminal_unsatisfied'),
        ),
      )
      .map((ticket) => String(ticket.number)),
  );
  const selected =
    entries.find((entry) => entry.key === selection) ?? entries.find((entry) => entry.bucket === 'work') ?? entries[0];
  const selectedGroup = selection ? groups.findIndex(([bucket]) => bucket === selected?.bucket) : -1;
  const page = pageChoice && pageChoice.selection === selection ? pageChoice.page : selectedGroup >= 2 ? 1 : 0;
  const visibleGroups = board ? groups.slice(page * 2, page * 2 + 2) : groups;
  return (
    <section className={board ? 'activity-board' : 'activity-list'} aria-label={board ? 'Activity board' : title}>
      {!board && (
        <GlassPane className="activity-summary" appearance="card">
          <div className="activity-summary-heading">
            <h2>{order?.root?.title ?? order?.title ?? title}</h2>
            <span className="activity-number" data-tone="work">
              {percent}%
            </span>
          </div>
          <GlassProgress label="Completed work" value={percent} />
          <span className="activity-detail-text">
            {done} of {total} done · {working} working
          </span>
        </GlassPane>
      )}
      {visibleGroups.map(([bucket, label]) => {
        const rows = entries.filter((entry) => entry.bucket === bucket);
        if (!board && rows.length === 0) return null;
        const heading =
          bucket === 'closed' &&
          rows.some(
            (row) =>
              row.status !== 'Done' ||
              row.end === undefined ||
              new Date(row.end).toDateString() !== new Date().toDateString(),
          )
            ? 'Completed'
            : label;
        const content = (
          <>
            <h2 className="activity-caption">
              {heading} <GlassTag size="sm">{rows.length}</GlassTag>
            </h2>
            <div className={board ? 'activity-board-cards' : 'activity-group'}>
              {rows.map((entry) => {
                const active = entry.bucket === 'work' || entry.bucket === 'you';
                const progressOnly =
                  board &&
                  active &&
                  entry.percent != null &&
                  entry.status !== 'Waiting for checks' &&
                  entry.status !== 'Stopped';
                return (
                  <div className="activity-work-item" key={entry.key}>
                    <GlassWorkCard
                      compact={!active && !board}
                      title={entry.title}
                      detail={board ? undefined : (entry.note ?? entry.gameTitle)}
                      image={entry.image}
                      variant={board ? 'board' : 'activity'}
                      progress={active ? entry.percent : undefined}
                      progressTone={entry.bucket === 'you' ? 'you' : 'work'}
                      status={progressOnly ? undefined : <ActivityStatus entry={entry} />}
                      blocked={board && !!entry.ticket && blocked.has(entry.ticket)}
                      selected={desktop ? selected?.key === entry.key : undefined}
                      onSelect={desktop ? () => onSelection(entry.key) : (entry.review ?? entry.open)}
                    />
                    {!board && <ActivityPlay entry={entry} />}
                  </div>
                );
              })}
            </div>
          </>
        );
        return board ? (
          <GlassPane
            className="activity-board-column"
            appearance="card"
            role="region"
            aria-label={heading}
            key={bucket}
          >
            {content}
          </GlassPane>
        ) : (
          <section className="activity-group" key={bucket} aria-label={heading}>
            {content}
          </section>
        );
      })}
      {board && (
        <GlassSegmented
          appearance="dots"
          label="Board columns"
          value={String(page)}
          options={boardPages}
          onValueChange={(value) => setPageChoice({ selection, page: Number(value) })}
        />
      )}
      {desktop && selected && <ActivityDetail entry={selected} entries={entries} order={order} />}
    </section>
  );
}

export function ActivityDetail({
  entry,
  entries,
  order,
}: {
  entry: ActivityEntry;
  entries: ActivityEntry[];
  order?: BuildOrderDocument;
}) {
  const issueUrl = entry.issueUrl && /^https?:\/\//i.test(entry.issueUrl) ? entry.issueUrl : undefined;
  const related = (label: string, items: ActivityEntry[]): ReactNode =>
    items.length > 0 && (
      <section className="activity-group" aria-label={label}>
        <h3 className="activity-caption">{label}</h3>
        {items.map((item) => (
          <GlassRow size="sm" key={item.key}>
            <ActivityStatus entry={item} />
            <span>
              {item.ticket ? `#${item.ticket} ` : ''}
              {item.title}
            </span>
          </GlassRow>
        ))}
      </section>
    );
  return (
    <aside className="activity-sidebar" aria-label="Ticket details">
      <GlassPane strong className="activity-detail">
        <div className="activity-summary-heading">
          {entry.ticket && <span className="activity-detail-text">#{entry.ticket}</span>}
          <h2>{entry.title}</h2>
          {entry.percent != null && (
            <span className="activity-number" data-tone={statusTone(entry)}>
              {Math.round(entry.percent)}%
            </span>
          )}
        </div>
        {entry.percent != null && (
          <GlassProgress
            value={entry.percent}
            label={`${entry.title} progress`}
            tone={entry.bucket === 'you' ? 'you' : entry.status === 'Done' ? 'done' : 'work'}
          />
        )}
        {entry.image && <img className="activity-detail-image" src={entry.image} alt="Latest round" />}
        <div className="activity-detail-status">
          <ActivityStatus entry={entry} />
          {(entry.note || entry.gameTitle) && (
            <span className="activity-detail-text">{entry.note ?? entry.gameTitle}</span>
          )}
        </div>
        {related('After', relatedEntries(order, entry, entries, 'after'))}
        {related('Unblocks', relatedEntries(order, entry, entries, 'unblocks'))}
        <div className="activity-detail-actions">
          <GlassButton tone="info" onClick={entry.review ?? entry.open}>
            {entry.review ? 'Open review' : 'Open chat'}
          </GlassButton>
          {issueUrl && (
            <a className="ogm-glass-button" href={issueUrl} aria-label="Open the issue">
              <Icon name="activityExternal" />
            </a>
          )}
        </div>
      </GlassPane>
    </aside>
  );
}
