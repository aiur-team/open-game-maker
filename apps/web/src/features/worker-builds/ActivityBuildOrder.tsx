import { Fragment, useRef } from 'react';
import type { BuildOrderDocument, BuildOrderTicket } from '../../../vendor/aiur-build-order/src/index.js';
import { GlassPane, GlassStatus, GlassTag, GlassWorkCard, placeholderLooks } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { BuildOrderConnections } from './BuildOrderConnections';
import type { WorkerBuild } from './BuildTracker';
import './activity-build-order.css';

type ActivityBuildCard = { image?: string; worker?: Pick<WorkerBuild, 'state' | 'percent' | 'source' | 'old'> };
export type ActivityBuildMedia = ReadonlyMap<string, ActivityBuildCard>;

type Props = {
  order: BuildOrderDocument;
  gameId: string;
  media?: ActivityBuildMedia;
  desktop: boolean;
  onOpen(ticket: BuildOrderTicket): void;
};

const incompleteDependency = (state: string | null) => state === 'blocking' || state === 'terminal_unsatisfied';
// Lane states the plan's own status can't name; a ticket in one shows it as the other Activity views do.
const LIVE = new Set(['human-review', 'ci-wait', 'error', 'parked']);
const estimate = (hours: number | null) => (hours == null ? undefined : `~${hours} h`);

const BUILD_STATUS: Record<string, { tone: 'work' | 'you' | 'done' | 'fail' | 'wait'; label: string }> = {
  'human-review': { tone: 'you', label: 'Waiting on you' },
  'ci-wait': { tone: 'wait', label: 'Waiting for checks' },
  error: { tone: 'fail', label: 'Stopped' },
  done: { tone: 'done', label: 'Done' },
  closed: { tone: 'wait', label: 'Closed' },
  running: { tone: 'work', label: 'Working' },
  failed: { tone: 'fail', label: 'Failed' },
  not_planned: { tone: 'wait', label: 'Not planned' },
  queued: { tone: 'wait', label: 'Queued' },
  parked: { tone: 'wait', label: 'Parked' },
  planned: { tone: 'wait', label: 'Planned' },
  open: { tone: 'wait', label: 'Planned' },
};
export const buildStatus = (status: string) =>
  BUILD_STATUS[status] ?? { tone: 'wait' as const, label: 'Status unknown' };

/** What a card says of its ticket: the plan's own status, or the live state of the worker on it. */
export function cardState(ticket: BuildOrderTicket, running: ActivityBuildCard['worker']) {
  const state = running?.state;
  const status = state && LIVE.has(state) ? state : ticket.status;
  // As in Activity's other views (#2598): 0% until one is reported, N/A when it could not be read.
  const unreported = running && (running.source === 'failed' ? 'unknown' : 0);
  return {
    status,
    progress:
      status === 'human-review' || status === 'running'
        ? (running?.percent ?? ticket.progress_percent ?? unreported)
        : undefined,
    progressTone: status === 'human-review' ? 'you' : running?.old ? 'wait' : 'work',
  } as const;
}

function TicketState({ status }: { status: string }) {
  const { tone, label } = buildStatus(status);
  return <GlassStatus tone={tone}>{label}</GlassStatus>;
}

export function BuildOrderTotals({ progress }: Pick<BuildOrderDocument, 'progress'>) {
  const metrics = [
    ['Complete', progress.percent == null ? 'N/A' : `${Math.round(progress.percent)}%`, 'work'],
    ['Total', progress.total ?? 'N/A', undefined],
  ] as const;
  return (
    <dl className="activity-build-metrics">
      {metrics.map(([label, value, tone]) => (
        <div key={label}>
          <dt className="activity-caption">{label}</dt>
          <dd className="activity-number" data-tone={tone}>
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function ActivityBuildOrder({ order, gameId, media, desktop, onOpen }: Props) {
  const graph = useRef<HTMLDivElement>(null);
  const findTickets = (ids: string[]) =>
    ids.flatMap((id) => {
      const ticket = order.byId.get(id);
      return ticket ? [ticket] : [];
    });
  const critical = findTickets(order.critical_path.tickets);
  const scheduled = new Set<string>();
  const waves = new Map<number | null, { label: string; tickets: BuildOrderTicket[] }>();
  for (const wave of order.waves) {
    const members = findTickets(wave.tickets).filter((ticket) => {
      if (scheduled.has(ticket.id)) return false;
      scheduled.add(ticket.id);
      return true;
    });
    const existing = waves.get(wave.index);
    if (existing) existing.tickets.push(...members);
    else waves.set(wave.index, { label: wave.label, tickets: members });
  }
  for (const ticket of order.tickets) {
    if (scheduled.has(ticket.id)) continue;
    const wave = waves.get(ticket.wave);
    if (wave) wave.tickets.push(ticket);
    else
      waves.set(ticket.wave, {
        label: ticket.wave == null ? 'No published wave' : `Wave ${ticket.wave}`,
        tickets: [ticket],
      });
  }
  const waiting = new Set(
    order.edges
      .filter((edge) => edge.kind === 'depends_on' && edge.fromKind === 'ticket' && incompleteDependency(edge.state))
      .map((edge) => edge.from),
  );
  const cover = (ticket: BuildOrderTicket) => ({
    image: media?.get(`${gameId}:${ticket.number}`)?.image,
    fallbackKey: ticket.number == null ? ticket.id : String(ticket.number),
  });
  const coverLooks = (tickets: BuildOrderTicket[]) =>
    placeholderLooks(
      tickets.map((ticket) => {
        const { image, fallbackKey } = cover(ticket);
        return image ? undefined : fallbackKey;
      }),
    );
  const criticalLooks = coverLooks(critical);
  const work = (ticket: BuildOrderTicket) => {
    const running = media?.get(`${gameId}:${ticket.number}`)?.worker;
    const state = running?.state;
    const status = state && LIVE.has(state) ? state : ticket.status;
    // As in Activity's other views (#2598): 0% until one is reported, N/A when it could not be read.
    const unreported = running && (running.source === 'failed' ? ('unknown' as const) : 0);
    const progress =
      status === 'human-review' || status === 'running'
        ? (running?.percent ?? ticket.progress_percent ?? unreported)
        : undefined;
    const progressTone: 'you' | 'wait' | 'work' = status === 'human-review' ? 'you' : running?.old ? 'wait' : 'work';
    return { status, progress, progressTone };
  };
  /* The board's `look` (Activity.dc.html, line 326): a card without a bar keeps its gradient clear of the ticket's bar
     too, a blue one while the ticket is queued. Only a queued card of the computer's waves does not. */
  const gradientTone = (ticket: BuildOrderTicket) => {
    const { status, progress, progressTone } = work(ticket);
    if (['queued', 'planned', 'open'].includes(status)) return 'work';
    return progress == null ? undefined : progressTone === 'you' ? 'you' : 'work';
  };
  const open = (ticket: BuildOrderTicket) => (ticket.number == null ? undefined : () => onOpen(ticket));
  const wavesPane = (
    <div key="waves" className="activity-build-graph" ref={graph} aria-label="Build order waves">
      <BuildOrderConnections mapRef={graph} order={order} direction="vertical" />
      {[...waves]
        .sort(([left], [right]) => (left ?? Number.MAX_SAFE_INTEGER) - (right ?? Number.MAX_SAFE_INTEGER))
        .map(([index, wave]) => {
          const looks = coverLooks(wave.tickets);
          const estimates = wave.tickets.flatMap((ticket) =>
            ticket.estimate_hours == null ? [] : [ticket.estimate_hours],
          );
          const hours =
            estimates.length === wave.tickets.length && estimates.length > 0
              ? estimate(estimates.reduce((total, value) => total + value, 0))
              : undefined;
          return (
            <section key={index ?? 'unassigned'} aria-label={wave.label} className="activity-build-wave">
              <h3 className="activity-caption">
                {wave.label} <GlassTag size="sm">{wave.tickets.length}</GlassTag>
                {hours && <small>{hours}</small>}
              </h3>
              <div className="activity-build-cards">
                {wave.tickets.map((ticket, row) => {
                  const { status, ...bar } = work(ticket);
                  return (
                    <div key={ticket.id} data-build-ticket={ticket.id}>
                      <GlassWorkCard
                        {...cover(ticket)}
                        fallbackLook={looks[row]}
                        variant="build-order-wave"
                        title={ticket.title}
                        detail={estimate(ticket.estimate_hours)}
                        critical={ticket.critical}
                        blocked={waiting.has(ticket.id)}
                        {...bar}
                        gradientTone={desktop ? undefined : gradientTone(ticket)}
                        status={<TicketState status={status} />}
                        onSelect={open(ticket)}
                      />
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
    </div>
  );
  const pathPane = (
    <GlassPane key="critical-path" className="activity-build-path" surface="card">
      <h3 className="activity-caption">
        <span className="activity-build-path-phone">Path</span>
        <span className="activity-build-path-desktop">Critical path</span>
      </h3>
      {critical.length > 0 && (
        <div className="activity-build-chain">
          {critical.map((ticket, index) => (
            <Fragment key={ticket.id}>
              {index > 0 && (
                <>
                  <Icon name="pathArrow" />
                  {/* The phone's path is one line of text, with that text's own spaces. */}
                  <span className="activity-build-path-separator" aria-hidden="true">
                    {' → '}
                  </span>
                </>
              )}
              <GlassWorkCard
                {...cover(ticket)}
                fallbackLook={criticalLooks[index]}
                variant="build-order-path"
                compact
                gradientTone={gradientTone(ticket)}
                title={ticket.title}
                onSelect={open(ticket)}
              />
            </Fragment>
          ))}
        </div>
      )}
      <div className="activity-build-legend">
        <span data-state="cleared">Cleared</span>
        <span data-state="blocking">Blocking</span>
      </div>
    </GlassPane>
  );
  // Tasks that don't depend on each other have no path: the pane would be a label with nothing beside it.
  const hasPath = critical.length > 0 || order.edges.length > 0;
  return (
    <div className="activity-build-order">
      {order.status !== 'known' && (
        <p role="status">{order.statusReason ?? 'Build order information may be incomplete.'}</p>
      )}
      <BuildOrderTotals progress={order.progress} />
      {!hasPath ? wavesPane : desktop ? [wavesPane, pathPane] : [pathPane, wavesPane]}
    </div>
  );
}
