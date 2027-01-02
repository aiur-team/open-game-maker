import { Link } from 'react-router';
import { useState } from 'react';
import {
  GlassPane,
  GlassProgress,
  GlassSegmented,
  GlassStatus,
  GlassTag,
  GlassWorkCard,
  placeholderLooks,
} from '../../components/glass';
import { useFocusable } from '../../lib/input/focus';
import type { BuildOrderDocument } from '../../../vendor/aiur-build-order/src/index.js';
import type { Bucket } from './useActivityGames';
import { activityWorkingCount } from './activity-order';
import './activity-table.css';

export { useActivityDesktop } from '../../features/worker-builds/useActivityDesktop';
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
  /** An error hid the percent. */
  percentUnread?: boolean;
  /** The percent is an old report. */
  old?: boolean;
  image?: string;
  note?: string | null;
  /** When its worker was last active, while it tells no step. */
  active?: string;
  issueUrl?: string | null;
  start?: number;
  end?: number;
  canPlay?: boolean;
  open(): void;
};

/** The placeholder of each row without a picture. */
export const rowLooks = (rows: ActivityEntry[]) =>
  placeholderLooks(rows.map(({ image, ticket, key }) => (image ? undefined : (ticket ?? key))));

export function statusTone(entry: ActivityEntry) {
  if (entry.status === 'Stopped' || entry.status === 'Failed') return 'fail';
  if (entry.bucket === 'closed') return entry.status === 'Done' ? 'done' : 'wait';
  return entry.bucket === 'next' ? 'wait' : entry.bucket;
}

export const workerPercent = ({
  percent,
  source,
  old,
}: {
  percent?: number | null;
  source?: string;
  old?: boolean;
}) => ({
  percent,
  percentUnread: source === 'failed',
  old,
});
/** An open task always shows a percent (Kevin, #2598): 0 until somebody reports one, unknown only after an error. */
export const openPercent = (entry: ActivityEntry) =>
  entry.percent ?? (entry.percentUnread || entry.status === 'Status unknown' ? 'unknown' : 0);
/** A closed task that was never done has none. */
const shownPercent = (entry: ActivityEntry) => (entry.bucket === 'closed' ? entry.percent : openPercent(entry));
export const percentText = (percent: number | 'unknown') => (percent === 'unknown' ? 'N/A' : `${Math.round(percent)}%`);
const progressTone = ({ bucket, old, status }: ActivityEntry) =>
  status === 'Done'
    ? 'done'
    : bucket === 'you'
      ? 'you'
      : bucket === 'next' || bucket === 'closed' || old
        ? 'wait'
        : 'work';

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

/** As on the board: a card shows no label where its column already says the same. */
const columnSaysStatus = (entry: ActivityEntry) =>
  entry.bucket === 'you' || (entry.bucket === 'work' && entry.status === 'Working');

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
          const looks = rowLooks(rows);
          return (
            <GlassPane className="activity-board-column" surface="card" role="region" aria-label={label} key={column}>
              <h2 className="activity-caption">
                {label} <GlassTag size="sm">{rows.length}</GlassTag>
              </h2>
              <div className="activity-board-cards">
                {rows.map((entry, index) => {
                  const progress = entry.bucket === 'closed' ? undefined : openPercent(entry);
                  const status = entry.bucket === 'you' ? 'Waiting on you' : entry.status;
                  return (
                    <div className="activity-board-item" key={entry.key}>
                      <GlassWorkCard
                        title={entry.title}
                        image={entry.image}
                        fallbackKey={entry.ticket ?? entry.key}
                        fallbackLook={looks[index]}
                        variant="board"
                        progress={progress}
                        progressTone={progressTone(entry)}
                        status={!columnSaysStatus(entry) && <ActivityStatus entry={entry} />}
                        blocked={entry.ticket != null && blocked.has(entry.ticket)}
                        onSelect={entry.open}
                        aria-label={[
                          entry.title,
                          status,
                          progress == null ? undefined : percentText(progress),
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
        const looks = rowLooks(rows);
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
            {rows.map((entry, index) => {
              return (
                <div className="activity-work-item" key={entry.key}>
                  <GlassWorkCard
                    title={entry.title}
                    detail={entry.note ?? entry.active ?? entry.gameTitle}
                    image={entry.image}
                    fallbackKey={entry.ticket ?? entry.key}
                    fallbackLook={looks[index]}
                    variant="activity"
                    progress={shownPercent(entry)}
                    progressTone={progressTone(entry)}
                    status={<ActivityStatus entry={entry} />}
                    onSelect={entry.open}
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

/** The table's bar and percent. */
function ActivityTableProgress({ entry }: { entry: ActivityEntry }) {
  const percent = shownPercent(entry);
  if (percent == null) return null;
  const unknown = percent === 'unknown';
  return (
    <span className="activity-table-progress">
      <GlassProgress
        as="span"
        size="lg"
        value={unknown ? 0 : percent}
        aria-valuetext={unknown ? percentText(percent) : undefined}
        label={`${entry.title} progress`}
        tone={entry.bucket === 'you' ? 'you' : entry.status === 'Done' ? 'done' : 'work'}
      />
      <span className="activity-number" data-tone={unknown ? 'wait' : statusTone(entry)}>
        {percentText(percent)}
      </span>
    </span>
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
              {['#', 'Task', 'State', 'Agent', 'Progress', 'Est'].map((label) => (
                <th scope="col" key={label}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          {sections
            .filter(({ rows }) => rows.length > 0)
            .map(({ label, rows }) => ({ label, rows, looks: rowLooks(rows) }))
            .map(({ label, rows, looks }) => (
              <tbody key={label} className="ogm-work-table-group ogm-card-surface">
                <tr>
                  <th scope="rowgroup" colSpan={7} className="activity-table-section">
                    <span className="activity-caption">
                      {label} <GlassTag size="sm">{rows.length}</GlassTag>
                    </span>
                  </th>
                </tr>
                {rows.map((entry, index) => (
                  <tr key={entry.key} data-tone={statusTone(entry)}>
                    <td>
                      <GlassWorkCard
                        title={entry.title}
                        variant="thumbnail"
                        image={entry.image}
                        fallbackKey={entry.ticket ?? entry.key}
                        fallbackLook={looks[index]}
                      />
                    </td>
                    <td>{entry.queuePosition != null && `Q${entry.queuePosition}`}</td>
                    <td>
                      <div className="activity-table-ticket">
                        <GlassWorkCard
                          title={entry.title}
                          variant="table-action"
                          detail={entry.gameTitle}
                          onSelect={entry.open}
                        />
                        <ActivityPlay entry={entry} />
                      </div>
                    </td>
                    <td>
                      {/* The row has no note, and its title stays in place: the state itself says it. */}
                      <ActivityStatus entry={entry.active ? { ...entry, status: entry.active } : entry} />
                    </td>
                    {/* No agent per ticket in the Activity read yet; the board leaves the cell empty too. */}
                    <td />
                    <td>
                      <ActivityTableProgress entry={entry} />
                    </td>
                    <td>{entry.estimate != null && `~${entry.estimate} h`}</td>
                  </tr>
                ))}
              </tbody>
            ))}
        </table>
      </div>
    </section>
  );
}
