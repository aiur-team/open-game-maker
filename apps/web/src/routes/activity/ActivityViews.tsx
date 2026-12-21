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
import { useFocusable } from '../../lib/input/focus';
import type { BuildOrderDocument } from '../../../vendor/aiur-build-order/src/index.js';
import type { Bucket } from './useActivityGames';
import { activityWorkingCount, relatedEntries } from './activity-order';

export type ActivityEntry = {
  key: string;
  gameId: string;
  gameTitle?: string;
  ticket?: string;
  title: string;
  boardColumn?: BoardColumn;
  queuePosition?: number;
  estimate?: number | null;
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

export function ActivityStatus({ entry }: { entry: ActivityEntry }) {
  return <GlassStatus tone={statusTone(entry)}>{entry.bucket === 'you' ? 'Waiting on you' : entry.status}</GlassStatus>;
}

export function ActivityPlay({ entry, spatialFocus = false }: { entry: ActivityEntry; spatialFocus?: boolean }) {
  const { ref, focusSelf } = useFocusable({ focusable: spatialFocus && Boolean(entry.canPlay) });
  if (!entry.canPlay) return null;
  return (
    <Link
      ref={ref}
      className="ogm-glass-orb ogm-tone-go ogm-size-md ogm-glass-play"
      to={`/g/${encodeURIComponent(entry.gameId)}`}
      aria-label={`Play ${entry.title}${entry.gameTitle ? ` in ${entry.gameTitle}` : ''}`}
      onFocus={spatialFocus ? () => focusSelf() : undefined}
    >
      <svg viewBox="0 0 24 24" width={24} height={24} aria-hidden="true">
        <path d="M6.5 5.5v13l11-6.5z" fill="currentColor" />
      </svg>
    </Link>
  );
}

const groups = [
  ['you', 'Needs you'],
  ['work', 'Working'],
  ['next', 'Next'],
  ['closed', 'Done today'],
] as const;
const boardColumns = [
  ['backlog', 'Backlog'],
  ['todo', 'Todo'],
  ['progress', 'In progress'],
  ['review', 'In review'],
  ['done', 'Done'],
] as const;
type BoardColumn = (typeof boardColumns)[number][0];
const boardPages = [0, 1, 2].map((page) => ({
  value: String(page),
  ariaLabel: boardColumns
    .slice(page * 2, page * 2 + 2)
    .map(([, label]) => label)
    .join(' and '),
  label: null,
}));

const columnFor = (entry: ActivityEntry): BoardColumn =>
  entry.boardColumn ??
  (entry.bucket === 'closed'
    ? 'done'
    : entry.bucket === 'you'
      ? 'review'
      : entry.bucket === 'work'
        ? 'progress'
        : 'todo');

export function ActivityWorkViews({
  entries,
  title,
  board,
  order,
  desktop,
  selection,
}: {
  entries: ActivityEntry[];
  title: string;
  board: boolean;
  order?: BuildOrderDocument;
  desktop: boolean;
  selection?: string;
}) {
  const [pageChoice, setPageChoice] = useState<{ selection: string | undefined; page: number }>();
  if (board) {
    const selected = entries.find((entry) => entry.key === selection);
    const selectedColumn = selected ? boardColumns.findIndex(([column]) => column === columnFor(selected)) : -1;
    const page =
      pageChoice && pageChoice.selection === selection
        ? pageChoice.page
        : selectedColumn < 0
          ? 1
          : Math.floor(selectedColumn / 2);
    const visibleColumns = desktop ? boardColumns : boardColumns.slice(page * 2, page * 2 + 2);
    const blocked = new Set(
      order?.edges
        .filter(
          (edge) => edge.kind === 'depends_on' && (edge.state === 'blocking' || edge.state === 'terminal_unsatisfied'),
        )
        .map((edge) => String(order.byId.get(edge.from)?.number)),
    );
    return (
      <section className="activity-board" aria-label="Activity board">
        {visibleColumns.map(([column, label]) => {
          const rows = entries.filter((entry) => columnFor(entry) === column);
          return (
            <GlassPane className="activity-board-column" surface="card" role="region" aria-label={label} key={column}>
              <h2 className="activity-caption">
                {label} <GlassTag size="sm">{rows.length}</GlassTag>
              </h2>
              <div className="activity-board-cards">
                {rows.map((entry) => {
                  const active = entry.bucket === 'work' || entry.bucket === 'you';
                  const progress = active || entry.status === 'Stopped' ? entry.percent : undefined;
                  const showState = !active || progress == null || entry.status === 'Waiting for checks';
                  const status = entry.bucket === 'you' ? 'Waiting on you' : entry.status;
                  return (
                    <div className="activity-board-item" key={entry.key}>
                      <GlassWorkCard
                        title={entry.title}
                        image={entry.image}
                        fallbackKey={entry.ticket ?? entry.key}
                        variant="board"
                        progress={progress}
                        progressTone={entry.bucket === 'you' ? 'you' : 'work'}
                        status={showState ? <ActivityStatus entry={entry} /> : undefined}
                        blocked={entry.ticket != null && blocked.has(entry.ticket)}
                        onSelect={entry.review ?? entry.open}
                        aria-label={[
                          entry.title,
                          status,
                          progress == null ? undefined : `${Math.round(progress)}%`,
                          entry.gameTitle,
                        ]
                          .filter(Boolean)
                          .join(', ')}
                        spatialFocus
                      />
                      {entry.canPlay && <ActivityPlay entry={entry} spatialFocus />}
                    </div>
                  );
                })}
              </div>
            </GlassPane>
          );
        })}
        {!desktop && (
          <GlassSegmented
            appearance="dots"
            label="Board columns"
            spatialFocus="enabled"
            value={String(page)}
            options={boardPages}
            onValueChange={(value) => setPageChoice({ selection, page: Number(value) })}
          />
        )}
      </section>
    );
  }

  if (desktop) return <ActivityDesktopList entries={entries} title={title} />;

  const progress = order?.progress.status === 'known' ? order.progress : undefined;
  const working = activityWorkingCount(progress) ?? entries.filter((entry) => entry.bucket === 'work').length;
  const done = progress?.done ?? entries.filter((entry) => entry.status === 'Done').length;
  const total = progress?.total ?? entries.length;
  const percent = Math.round(progress?.percent ?? (total > 0 ? (done / total) * 100 : 0));
  return (
    <section className="activity-list" aria-label={title}>
      <GlassPane className="activity-summary" surface="card">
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
      {groups.map(([bucket, label]) => {
        const rows = entries.filter((entry) => entry.bucket === bucket);
        if (rows.length === 0) return null;
        const heading =
          bucket === 'closed' &&
          rows.some(
            (row) =>
              row.status !== 'Done' ||
              row.end == null ||
              new Date(row.end).toDateString() !== new Date().toDateString(),
          )
            ? 'Completed'
            : label;
        return (
          <section className="activity-group" key={bucket} aria-label={heading}>
            <h2 className="activity-caption">
              {heading} <GlassTag size="sm">{rows.length}</GlassTag>
            </h2>
            {rows.map((entry) => {
              const active = entry.bucket === 'work' || entry.bucket === 'you';
              return (
                <div className="activity-work-item" key={entry.key}>
                  <GlassWorkCard
                    compact={!active}
                    title={entry.title}
                    detail={entry.note ?? entry.gameTitle}
                    image={entry.image}
                    fallbackKey={entry.ticket ?? entry.key}
                    variant="activity"
                    progress={active ? entry.percent : undefined}
                    progressTone={entry.bucket === 'you' ? 'you' : 'work'}
                    status={<ActivityStatus entry={entry} />}
                    onSelect={entry.review ?? entry.open}
                  />
                  <ActivityPlay entry={entry} />
                </div>
              );
            })}
          </section>
        );
      })}
    </section>
  );
}

function ActivityDesktopList({ entries, title }: { entries: ActivityEntry[]; title: string }) {
  const sections = [
    { label: 'Live', rows: entries.filter(({ bucket }) => bucket === 'you' || bucket === 'work') },
    {
      label: 'Planned, in build order',
      rows: entries
        .filter(({ bucket }) => bucket === 'next')
        .sort(
          (left, right) =>
            (left.queuePosition ?? Number.MAX_SAFE_INTEGER) - (right.queuePosition ?? Number.MAX_SAFE_INTEGER),
        ),
    },
    { label: 'Done', rows: entries.filter(({ bucket }) => bucket === 'closed') },
  ];
  return (
    <section className="activity-list" aria-label={title}>
      <div className="activity-table-scroll">
        <table className="activity-table" aria-label={`${title} activity`}>
          <thead>
            <tr>
              <th scope="col" aria-label="Preview" />
              {['#', 'Ticket', 'State', 'Agent', 'Progress', 'Est'].map((label) => (
                <th scope="col" key={label}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          {sections
            .filter(({ rows }) => rows.length > 0)
            .map(({ label, rows }) => (
              <tbody key={label} className="ogm-work-table-group ogm-card-surface">
                <tr>
                  <th scope="rowgroup" colSpan={7} className="activity-table-section">
                    <span className="activity-caption">
                      {label} <GlassTag size="sm">{rows.length}</GlassTag>
                    </span>
                  </th>
                </tr>
                {rows.map((entry) => (
                  <tr key={entry.key}>
                    <td>
                      <GlassWorkCard
                        title={entry.title}
                        variant="thumbnail"
                        image={entry.image}
                        fallbackKey={entry.ticket ?? entry.key}
                      />
                    </td>
                    <td>
                      {entry.queuePosition == null
                        ? entry.ticket
                          ? `#${entry.ticket}`
                          : '—'
                        : `Q${entry.queuePosition}`}
                    </td>
                    <td>
                      <div className="activity-table-ticket">
                        <GlassWorkCard
                          title={entry.title}
                          variant="table-action"
                          detail={entry.gameTitle}
                          onSelect={entry.review ?? entry.open}
                        />
                        <ActivityPlay entry={entry} />
                      </div>
                    </td>
                    <td>
                      <ActivityStatus entry={entry} />
                    </td>
                    <td>—</td>
                    <td>
                      {entry.percent == null ? (
                        '—'
                      ) : (
                        <span className="activity-table-progress">
                          <GlassProgress
                            as="span"
                            size="lg"
                            value={entry.percent}
                            label={`${entry.title} progress`}
                            tone={entry.bucket === 'you' ? 'you' : entry.status === 'Done' ? 'done' : 'work'}
                          />
                          <span className="activity-number" data-tone={statusTone(entry)}>
                            {Math.round(entry.percent)}%
                          </span>
                        </span>
                      )}
                    </td>
                    <td>{entry.estimate == null ? '—' : `~${entry.estimate} h`}</td>
                  </tr>
                ))}
              </tbody>
            ))}
        </table>
      </div>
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
  const { ref: chatRef, focusSelf: focusChat } = useFocusable();
  const { ref: issueRef, focusSelf: focusIssue } = useFocusable({ focusable: Boolean(issueUrl) });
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
          <GlassButton ref={chatRef} tone="info" onFocus={() => focusChat()} onClick={entry.review ?? entry.open}>
            {entry.review ? 'Open review' : 'Open chat'}
          </GlassButton>
          {issueUrl && (
            <a
              ref={issueRef}
              className="ogm-glass-button"
              href={issueUrl}
              aria-label="Open the issue"
              onFocus={() => focusIssue()}
            >
              <Icon name="activityExternal" />
            </a>
          )}
        </div>
      </GlassPane>
    </aside>
  );
}
