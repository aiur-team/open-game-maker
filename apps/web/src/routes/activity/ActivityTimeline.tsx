import { useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { GlassButton, GlassPane, GlassProgress, GlassSelect, GlassWorkCard } from '../../components/glass';
import { GlassTimelineSpan } from '../../components/glass/GlassTimelineSpan';
import { useBuildOrder } from '../../features/worker-builds/useBuildOrder';
import { useFocusable } from '../../lib/input/focus';
import type { BuildOrderDocument } from '../../../vendor/aiur-build-order/src/index.js';
import { ActivityDetail, ActivityPlay, statusTone, type ActivityEntry } from './ActivityViews';
import { activityPlanTickets, activityTime, activityWorkingCount, ticketEntry } from './activity-order';

const HOUR = 3_600_000;
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hourCycle: 'h23' });
const day = new Intl.DateTimeFormat(undefined, { month: 'numeric', day: 'numeric' });

type PhaseRow = { entry: ActivityEntry; phase: number | null; waits: string[] };

function buildRows(
  order: BuildOrderDocument,
  gameId: string,
  activity: ActivityEntry[],
  openTicket: (gameId: string, ticket: string, title: string) => void,
  now: number,
): PhaseRow[] {
  const activityByTicket = new Map<string, ActivityEntry>();
  for (const entry of activity) {
    if (entry.ticket && !activityByTicket.has(entry.ticket)) activityByTicket.set(entry.ticket, entry);
  }
  const planned = new Set<string>();
  const canonicalIds = new Set(activityPlanTickets(order).map(({ ticket }) => ticket.id));
  const result = order.tickets
    .filter((ticket) => canonicalIds.has(ticket.id))
    .map((ticket) => {
      const entry = ticketEntry(
        ticket,
        gameId,
        ticket.number == null ? undefined : activityByTicket.get(String(ticket.number)),
        openTicket,
      );
      planned.add(entry.key);
      const wave = order.waves.find((item) => item.tickets.includes(ticket.id));
      const estimate = ticket.estimate_hours;
      const start = entry.start ?? activityTime(wave?.starts_at);
      const end =
        entry.end ??
        (start === undefined
          ? undefined
          : estimate !== null && estimate > 0
            ? start + estimate * HOUR
            : (activityTime(wave?.ends_at) ?? (entry.bucket === 'work' ? now : undefined)));
      const dependencies = ticket.edges.filter((edge) => edge.kind === 'depends_on' && edge.from === ticket.id);
      return {
        entry: { ...entry, start, end },
        phase: ticket.phase,
        waits: dependencies
          .filter((edge) => edge.state === 'blocking' || edge.state === 'terminal_unsatisfied')
          .map((edge) => order.byId.get(edge.to)?.title ?? order.gatesByKey.get(edge.to)?.title ?? edge.to),
      };
    });
  return [
    ...result,
    ...activity
      .filter((entry) => !planned.has(entry.key))
      .map((entry) => ({
        entry,
        phase: null,
        waits: [],
      })),
  ];
}

function timelineRange(rows: PhaseRow[]) {
  const times = rows.flatMap(({ entry }) => [entry.start, entry.end].filter((time) => time !== undefined));
  if (times.length === 0) return undefined;
  const from = Math.floor(Math.min(...times) / HOUR) * HOUR;
  const to = Math.max(from + HOUR, Math.ceil(Math.max(...times) / HOUR) * HOUR);
  const position = (at: number) => ((at - from) / (to - from)) * 100;
  const format = to - from > 24 * HOUR ? day : clock;
  const labels = [0, 1, 2, 3].map((slot) => format.format(from + (slot * (to - from)) / 3).replace(/^0(\d:)/u, '$1'));
  return { position, labels, format };
}

export function ActivityTimeline({
  games,
  creatorId,
  entries,
  openTicket,
  media,
  desktop,
  selection,
  onSelection,
}: {
  games: { id: string; title: string }[];
  creatorId: string;
  entries: ActivityEntry[];
  media: ReadonlyMap<string, { image?: string; issueUrl?: string | null; question?: string | null }>;
  openTicket: (gameId: string, ticket: string, title: string) => void;
  desktop: boolean;
  selection: string | undefined;
  onSelection: (key: string) => void;
}) {
  const [gameChoice, setGame] = useState<string>();
  const pickedActivity = entries.find((entry) => entry.key === selection);
  const gameId = games.find((game) => game.id === (gameChoice ?? pickedActivity?.gameId))?.id ?? games[0]?.id;
  const [featureChoice, setFeature] = useState<{ gameId: string; value: string }>();
  const build = useBuildOrder(gameId, creatorId, featureChoice?.gameId === gameId ? featureChoice?.value : undefined);
  const order = build.document;
  const now = Date.now();
  const activity = entries.filter((entry) => entry.gameId === gameId);
  const rows =
    order && gameId
      ? buildRows(order, gameId, activity, openTicket, now).map((row) => {
          const card = media.get(row.entry.key);
          if (!card) return row;
          return {
            ...row,
            entry: {
              ...row.entry,
              image: row.entry.image ?? card.image,
              issueUrl: row.entry.issueUrl ?? card.issueUrl,
              note: row.entry.note ?? card.question,
            },
          };
        })
      : activity.map((entry) => ({ entry, phase: null, waits: [] }));
  const phases = [...new Set(rows.map((row) => row.phase))].sort((a, b) => (a ?? Infinity) - (b ?? Infinity));
  const interactiveKeys = new Set(activity.map((entry) => entry.key));
  const selected =
    rows.find((row) => row.entry.key === selection) ??
    rows.find((row) => interactiveKeys.has(row.entry.key) && row.entry.bucket === 'work') ??
    rows.find((row) => row.entry.bucket === 'work' && row.entry.ticket) ??
    rows.find((row) => row.entry.ticket || interactiveKeys.has(row.entry.key));
  const timeline = timelineRange(rows);
  const nowPosition = timeline?.position(now);
  const plannedWorking = rows.filter(({ entry }) => entry.bucket === 'work').length;
  const known = order?.progress.status === 'known' ? order.progress : undefined;
  const estimate = order?.critical_path.status === 'known' ? order.critical_path.hours : undefined;
  const currentSelection = (entry: ActivityEntry) => {
    if (desktop) onSelection(entry.key);
    else (entry.review ?? entry.open)();
  };
  return (
    <section className="activity-timeline" aria-label="Activity timeline">
      {(games.length > 1 || build.available.length > 1) && (
        <div className="activity-timeline-options">
          {games.length > 1 && (
            <GlassSelect aria-label="Timeline game" value={gameId} onChange={(event) => setGame(event.target.value)}>
              {games.map(({ id, title }) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </GlassSelect>
          )}
          {build.available.length > 1 && gameId && (
            <GlassSelect
              aria-label="Build order"
              value={build.feature}
              onChange={(event) => setFeature({ gameId, value: event.target.value })}
            >
              {build.available.map((feature) => (
                <option key={feature} value={feature}>
                  {feature}
                </option>
              ))}
            </GlassSelect>
          )}
        </div>
      )}
      {build.loading && <p role="status">Loading build order…</p>}
      {build.error && (
        <GlassPane className="activity-error" role="alert">
          <span>Build order unavailable.</span>
          <GlassButton size="sm" onClick={build.retry}>
            Retry
          </GlassButton>
        </GlassPane>
      )}
      {order && order.status !== 'known' && (
        <p role="status">
          {order.statusReason ??
            (order.status === 'stale' ? 'Build order data is stale.' : 'Build order data is incomplete.')}
        </p>
      )}
      {!build.loading && !build.error && rows.length === 0 && <p>Nothing scheduled.</p>}
      {rows.length > 0 && (
        <>
          <GlassPane className="activity-timeline-summary">
            <div>
              <span className="activity-number" data-tone="work">
                {known?.percent == null ? '—' : `${Math.round(known.percent)}%`}
              </span>
              <span className="activity-caption">Done</span>
            </div>
            <div>
              <span className="activity-number">{activityWorkingCount(known) ?? plannedWorking}</span>
              <span className="activity-caption">Working</span>
            </div>
            <div>
              <span className="activity-number">{estimate == null ? '—' : `~${estimate} h`}</span>
              <span className="activity-caption">Estimate</span>
            </div>
          </GlassPane>
          <GlassPane className="activity-timeline-chart">
            {timeline && (
              <div className="activity-timeline-axis" aria-hidden="true">
                {timeline.labels.map((label, index) => (
                  <span key={index}>{label}</span>
                ))}
              </div>
            )}
            {phases.map((phase) => {
              const items = rows.filter((row) => row.phase === phase);
              const label = phase === null ? 'Unscheduled' : `Phase ${phase}`;
              const progress = items.map(({ entry }) => entry.percent).filter((percent) => percent != null);
              const percent =
                progress.length === items.length
                  ? Math.round(progress.reduce((sum, value) => sum + value, 0) / progress.length)
                  : undefined;
              return (
                <section className="activity-timeline-phase" aria-label={label} key={label}>
                  <header className="activity-timeline-phase-heading">
                    <h2 className="activity-caption">{label}</h2>
                    {percent != null && (
                      <GlassProgress
                        label={`${label} progress`}
                        value={percent}
                        tone={percent === 100 ? 'done' : 'work'}
                      />
                    )}
                    {percent != null && <span className="activity-detail-text">{percent}%</span>}
                  </header>
                  {items.map(({ entry, waits }) => {
                    const startAt = entry.start ?? entry.end;
                    const endAt = entry.end ?? entry.start;
                    const start = timeline && startAt != null ? Math.min(timeline.position(startAt), 99.5) : undefined;
                    const width =
                      timeline && endAt != null && start != null
                        ? Math.max(0, timeline.position(endAt) - start)
                        : undefined;
                    const label = [
                      entry.title,
                      entry.gameTitle,
                      entry.status,
                      entry.percent != null ? `${Math.round(entry.percent)}%` : null,
                      waits.length ? `waits on ${waits.join(', ')}` : null,
                      timeline && startAt != null && endAt != null
                        ? timeline.format.formatRange(startAt, Math.max(startAt, endAt))
                        : null,
                    ]
                      .filter(Boolean)
                      .join(', ');
                    const contents = (
                      <>
                        <GlassWorkCard
                          variant="timeline"
                          title={entry.title}
                          image={entry.image}
                          fallbackKey={entry.ticket ?? entry.key}
                        />
                        <GlassTimelineSpan
                          start={start}
                          width={width}
                          progress={entry.percent}
                          tone={statusTone(entry)}
                          blocked={waits.length > 0}
                          selected={selected?.entry.key === entry.key}
                        />
                      </>
                    );
                    return entry.ticket || interactiveKeys.has(entry.key) ? (
                      <ActivityTimelineTicket
                        key={entry.key}
                        entry={entry}
                        label={label}
                        selected={desktop ? selected?.entry.key === entry.key : undefined}
                        onSelect={() => currentSelection(entry)}
                      >
                        {contents}
                      </ActivityTimelineTicket>
                    ) : (
                      <div className="activity-timeline-row" key={entry.key} aria-label={label}>
                        {contents}
                      </div>
                    );
                  })}
                </section>
              );
            })}
            {nowPosition != null && nowPosition >= 0 && nowPosition <= 100 && (
              <div
                className="activity-timeline-now"
                style={{ '--activity-now': `${nowPosition}%` } as CSSProperties}
                aria-hidden="true"
              >
                <i />
              </div>
            )}
          </GlassPane>
          {desktop && selected && (
            <ActivityDetail entry={selected.entry} entries={rows.map((row) => row.entry)} order={order} />
          )}
        </>
      )}
    </section>
  );
}

function ActivityTimelineTicket({
  entry,
  label,
  selected,
  onSelect,
  children,
}: {
  entry: ActivityEntry;
  label: string;
  selected?: boolean;
  onSelect(): void;
  children: ReactNode;
}) {
  const { ref, focusSelf } = useFocusable();
  const ticket = (
    <GlassButton
      ref={ref}
      embedded
      tone="ghost"
      className="activity-timeline-row"
      onClick={onSelect}
      onFocus={() => focusSelf()}
      aria-label={label}
      aria-pressed={selected}
      title={label}
    >
      {children}
    </GlassButton>
  );
  return entry.canPlay ? (
    <div className="activity-timeline-playable">
      {ticket}
      <ActivityPlay entry={entry} spatialFocus />
    </div>
  ) : (
    ticket
  );
}
