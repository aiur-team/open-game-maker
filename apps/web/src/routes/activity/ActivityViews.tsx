import { useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router';
import {
  GlassButton,
  GlassMenuItem,
  GlassPane,
  GlassProgress,
  GlassSegmented,
  GlassStatus,
} from '../../components/glass';
import { useFocusable } from '../../lib/input/focus';
import type { Bucket } from './useActivityGames';

export type ActivityEntry = {
  key: string;
  gameId: string;
  gameTitle?: string;
  title: string;
  bucket: Bucket | 'closed';
  status: string;
  percent?: number | null;
  image?: string;
  startedAt?: number;
  endedAt?: number;
  canPlay?: boolean;
  open(): void;
};

export function activityTime(value?: string | null) {
  const timestamp = value ? Date.parse(value) : NaN;
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

function statusTone(entry: ActivityEntry) {
  if (entry.status === 'Stopped') return 'fail';
  if (entry.bucket === 'closed') return entry.status === 'Done' ? 'done' : 'wait';
  return entry.bucket === 'next' ? 'wait' : entry.bucket;
}

function ActivityPlay({ entry, focusable = false }: { entry: ActivityEntry; focusable?: boolean }) {
  const { ref, focusSelf } = useFocusable({ focusable });
  return (
    <Link
      ref={ref}
      onFocus={focusable ? () => focusSelf() : undefined}
      className="ogm-glass-button ogm-tone-go ogm-size-sm"
      to={`/g/${encodeURIComponent(entry.gameId)}`}
      aria-label={`Play ${entry.title}${entry.gameTitle ? ` in ${entry.gameTitle}` : ''}`}
    >
      Play
    </Link>
  );
}

function ActivityTicketContent({ entry }: { entry: ActivityEntry }) {
  return (
    <>
      <span className="activity-ticket-title">
        <span>{entry.title}</span>
        {entry.percent != null && <b>{entry.percent}%</b>}
      </span>
      {entry.percent != null && (
        <GlassProgress
          as="span"
          label={`${entry.title} progress`}
          value={entry.percent}
          tone={entry.bucket === 'you' ? 'you' : 'work'}
          aria-hidden="true"
        />
      )}
      <GlassStatus tone={statusTone(entry)}>{entry.bucket === 'you' ? 'Waiting on you' : entry.status}</GlassStatus>
    </>
  );
}

export function ActivityListRow({ entry }: { entry: ActivityEntry }) {
  const row = (
    <GlassMenuItem
      className="activity-row ogm-menu-glossy"
      onClick={entry.open}
      data-bucket={entry.bucket}
      data-progress={entry.percent != null}
    >
      <ActivityTicketContent entry={entry} />
    </GlassMenuItem>
  );
  return entry.canPlay ? (
    <div className="activity-closed-row">
      {row}
      <ActivityPlay entry={entry} />
    </div>
  ) : (
    row
  );
}

const BOARD_COLUMNS = [
  ['you', 'Needs you'],
  ['work', 'Working'],
  ['next', 'Next'],
  ['closed', 'Completed'],
] as const;

const BOARD_PAIRS = [
  { value: 'active', label: null, ariaLabel: 'Needs you and Working' },
  { value: 'later', label: null, ariaLabel: 'Next and Completed' },
] as const;

// Match the wide board breakpoint in activity.css, where the pager is not needed.
const wideBoardQuery = '(min-width: 1000px)';
function subscribeWideBoard(callback: () => void) {
  const media = window.matchMedia?.(wideBoardQuery);
  media?.addEventListener?.('change', callback);
  return () => media?.removeEventListener?.('change', callback);
}
function wideBoardSnapshot() {
  return window.matchMedia?.(wideBoardQuery).matches ?? false;
}

export function ActivityBoard({ entries }: { entries: readonly ActivityEntry[] }) {
  const [pair, setPair] = useState<string>('active');
  const wideBoard = useSyncExternalStore(subscribeWideBoard, wideBoardSnapshot, () => false);
  // The two feeds can overlap. The board shows one current status, keeping a confirmed
  // completion until there is evidence that the ticket started again.
  const currentByKey = new Map(entries.filter(({ bucket }) => bucket === 'closed').map((entry) => [entry.key, entry]));
  for (const entry of entries) {
    if (entry.bucket === 'closed') continue;
    const completed = currentByKey.get(entry.key);
    if (
      !completed ||
      (entry.startedAt !== undefined && completed.endedAt !== undefined && entry.startedAt > completed.endedAt)
    ) {
      currentByKey.set(entry.key, entry);
    }
  }
  return (
    <section className="activity-board" aria-label="Activity board">
      {BOARD_COLUMNS.map(([bucket, label]) => {
        const column = entries.filter((entry) => entry.bucket === bucket && currentByKey.get(entry.key) === entry);
        const visibleInPair = pair === (bucket === 'you' || bucket === 'work' ? 'active' : 'later');
        const focusable = wideBoard || visibleInPair;
        return (
          <GlassPane
            className="activity-board-column"
            surface="well"
            role="region"
            aria-label={label}
            data-visible-in-pair={visibleInPair}
            key={bucket}
          >
            <h2>
              <span>{label}</span>
              <GlassStatus size="sm" tone="wait">
                {column.length}
              </GlassStatus>
            </h2>
            <div className="activity-board-cards">
              {column.map((entry) => (
                <div className="activity-board-item" key={entry.key}>
                  <ActivityBoardTicket entry={entry} focusable={focusable} />
                  {entry.canPlay && <ActivityPlay entry={entry} focusable={focusable} />}
                </div>
              ))}
            </div>
          </GlassPane>
        );
      })}
      {!wideBoard && (
        <div className="activity-board-pager">
          <GlassSegmented
            appearance="dots"
            label="Columns"
            spatialFocus="enabled"
            value={pair}
            onValueChange={setPair}
            options={BOARD_PAIRS}
          />
        </div>
      )}
    </section>
  );
}

function ActivityBoardTicket({ entry, focusable }: { entry: ActivityEntry; focusable: boolean }) {
  const { ref, focusSelf } = useFocusable({ focusable });
  const status = entry.bucket === 'you' ? 'Waiting on you' : entry.status;
  const percent = entry.bucket === 'you' || entry.bucket === 'work' ? entry.percent : undefined;
  return (
    <GlassMenuItem
      ref={ref}
      onFocus={() => focusSelf()}
      className="activity-board-ticket"
      card={{ image: entry.image, emphasis: entry.bucket === 'you' ? 'attention' : undefined }}
      onClick={entry.open}
      data-bucket={entry.bucket}
      aria-label={[entry.title, status, percent == null ? undefined : `${percent}%`, entry.gameTitle]
        .filter(Boolean)
        .join(', ')}
    >
      <span className="activity-board-title">{entry.title}</span>
      {percent == null || (entry.bucket === 'work' && status !== 'Working') ? (
        <GlassStatus tone={statusTone(entry)}>{status}</GlassStatus>
      ) : null}
      {percent != null && (
        <span className="activity-board-completion">
          <GlassProgress
            as="span"
            label={`${entry.title} progress`}
            value={percent}
            tone={entry.bucket === 'you' ? 'you' : 'work'}
            aria-hidden="true"
          />
          <b>{percent}%</b>
        </span>
      )}
      {entry.gameTitle && <small className="activity-entry-game">{entry.gameTitle}</small>}
    </GlassMenuItem>
  );
}

const HOUR = 3_600_000;
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const day = new Intl.DateTimeFormat(undefined, { month: 'numeric', day: 'numeric' });
const dateAndTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' });

function ActivityTimelineTicket({ entry }: { entry: ActivityEntry }) {
  const { ref, focusSelf } = useFocusable();
  return (
    <GlassButton
      ref={ref}
      onFocus={() => focusSelf()}
      tone="ghost"
      size="sm"
      embedded
      className="activity-timeline-title"
      onClick={entry.open}
      aria-label={[entry.title, entry.gameTitle, entry.status].filter(Boolean).join(', ')}
    >
      <span title={entry.title}>
        {entry.title}
        {entry.gameTitle && (
          <small className="activity-entry-game" title={entry.gameTitle}>
            {entry.gameTitle}
          </small>
        )}
      </span>
    </GlassButton>
  );
}

export function ActivityTimeline({ entries }: { entries: readonly ActivityEntry[] }) {
  const spans = entries
    .map((entry) => {
      const start = entry.startedAt ?? entry.endedAt;
      const end = start === undefined ? undefined : Math.max(start, entry.endedAt ?? start);
      return { entry, start, end };
    })
    .sort((left, right) => (left.start ?? Infinity) - (right.start ?? Infinity));
  const first = spans[0]?.start;
  const last = spans.reduce((latest, { end }) => Math.max(latest, end ?? latest), first ?? 0);
  const axisStart = Math.floor((first ?? 0) / HOUR) * HOUR;
  const axisEnd = Math.max(axisStart + HOUR, Math.ceil(last / HOUR) * HOUR);
  const duration = axisEnd - axisStart;
  const position = (timestamp: number) => `${((timestamp - axisStart) / duration) * 100}%`;
  const now = Date.now();
  const nowOnAxis = first !== undefined && now >= axisStart && now <= axisEnd;
  const format = duration > 24 * HOUR ? day : clock;
  return (
    <GlassPane className="activity-timeline" surface="card" role="region" aria-label="Activity timeline">
      {first !== undefined && (
        <div className="activity-timeline-axis" aria-hidden="true">
          {[0, 1, 2, 3].map((tick) => (
            <span key={tick}>{format.format(axisStart + (duration * tick) / 3)}</span>
          ))}
        </div>
      )}
      {nowOnAxis && (
        <div className="activity-timeline-now" aria-hidden="true">
          <span style={{ insetInlineStart: position(now) }} />
        </div>
      )}
      {spans.map(({ entry, start, end }) => (
        <div className="activity-timeline-row" key={`${entry.bucket === 'closed' ? 'closed' : 'live'}:${entry.key}`}>
          <ActivityTimelineTicket entry={entry} />
          <div className="activity-timeline-track" data-status={statusTone(entry)}>
            {start !== undefined && end !== undefined && (
              <time
                className="activity-timeline-bar"
                dateTime={new Date(end).toISOString()}
                title={start === end ? dateAndTime.format(end) : dateAndTime.formatRange(start, end)}
                data-instant={start === end}
                style={{
                  insetInlineStart:
                    start === end ? `clamp(0px, ${position(start)} - 2px, 100% - 4px)` : position(start),
                  inlineSize: `${((end - start) / duration) * 100}%`,
                }}
              >
                <span>{start === end ? dateAndTime.format(end) : dateAndTime.formatRange(start, end)}</span>
              </time>
            )}
          </div>
          {entry.canPlay && <ActivityPlay entry={entry} focusable />}
        </div>
      ))}
    </GlassPane>
  );
}
