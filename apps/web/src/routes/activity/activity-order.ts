import type { BuildOrderDocument, BuildOrderTicket } from '../../../vendor/aiur-build-order/src/index.js';
import type { ActivityEntry } from './ActivityViews';

export function activityTime(value?: string | null) {
  const timestamp = value ? Date.parse(value) : NaN;
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

export function activityWorkingCount(progress: BuildOrderDocument['progress'] | undefined) {
  const count = progress?.by_status?.running;
  return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : undefined;
}

const ticketKey = (gameId: string, number: number | null, id: string) => `${gameId}:${number ?? id}`;
const isTask = (ticket: BuildOrderTicket) => ticket.kind !== 'umbrella' && ticket.kind !== 'capstone';

/** The titles of what a planned task still waits for. */
export const waitsOn = (order: BuildOrderDocument, id: string) =>
  order.edges
    .filter(
      (edge) =>
        edge.kind === 'depends_on' &&
        edge.from === id &&
        (edge.state === 'blocking' || edge.state === 'terminal_unsatisfied'),
    )
    .map((edge) => order.byId.get(edge.to)?.title ?? order.gatesByKey.get(edge.to)?.title ?? edge.to);

export function ticketEntry(
  ticket: BuildOrderTicket,
  gameId: string,
  published: ActivityEntry | undefined,
  openTicket?: (gameId: string, ticket: string, title: string) => void,
): ActivityEntry {
  const closed = ['done', 'closed', 'failed', 'not_planned'].includes(ticket.status);
  const done = ticket.status === 'done' || ticket.status === 'closed';
  const bucket = closed ? 'closed' : ticket.status === 'running' ? 'work' : 'next';
  const status =
    ticket.status === 'unknown'
      ? 'Status unknown'
      : ticket.status === 'failed'
        ? 'Failed'
        : ticket.status === 'not_planned'
          ? 'Not planned'
          : done
            ? 'Done'
            : bucket === 'work'
              ? 'Working'
              : ticket.status === 'queued'
                ? 'Queued'
                : 'Planned';
  return {
    key: ticketKey(gameId, ticket.number, ticket.id),
    gameId,
    ticket: ticket.number == null ? undefined : String(ticket.number),
    title: ticket.title,
    bucket,
    status,
    open: () => {
      if (ticket.number != null) openTicket?.(gameId, String(ticket.number), ticket.title);
    },
    ...published,
    boardColumn:
      published?.boardColumn ?? (!published && bucket === 'next' && ticket.status !== 'queued' ? 'backlog' : undefined),
    estimate: ticket.estimate_hours,
    start: activityTime(ticket.started_at) ?? published?.start,
    end: activityTime(ticket.ended_at) ?? published?.end,
    issueUrl: published?.issueUrl ?? ticket.url,
    percent: published?.percent ?? ticket.progress_percent ?? (done ? 100 : undefined),
  };
}

export function activityPlanTickets(order: BuildOrderDocument, numberedTasksOnly = false) {
  const scheduled = new Set(order.waves.flatMap((wave) => wave.tickets));
  const ids = new Set([...scheduled, ...order.tickets.map((ticket) => ticket.id)]);
  const taskNumbers = new Set(order.tickets.filter(isTask).map((ticket) => ticket.number));
  const seen = new Set<number>();
  const result: { ticket: BuildOrderTicket; scheduled: boolean }[] = [];
  for (const id of ids) {
    const ticket = order.byId.get(id);
    if (!ticket) continue;
    const task = isTask(ticket);
    if (numberedTasksOnly && (ticket.number == null || !task)) continue;
    if (ticket.number != null) {
      if (seen.has(ticket.number) || (!task && taskNumbers.has(ticket.number))) continue;
      seen.add(ticket.number);
    }
    result.push({ ticket, scheduled: scheduled.has(id) });
  }
  return result;
}

export function activityWithPlan(
  entries: ActivityEntry[],
  order: BuildOrderDocument,
  gameId: string,
  openTicket: (gameId: string, ticket: string, title: string) => void,
) {
  const merged = [...entries];
  const existing = new Map(
    entries.flatMap((entry, index) =>
      entry.gameId === gameId && entry.ticket ? [[entry.ticket, index] as const] : [],
    ),
  );
  let queuePosition = 0;
  for (const { ticket, scheduled } of activityPlanTickets(order, true)) {
    const number = String(ticket.number);
    const index = existing.get(number);
    const previous = index == null ? undefined : merged[index];
    const entry = ticketEntry(ticket, gameId, previous, openTicket);
    const waits = entry.bucket === 'next' ? waitsOn(order, ticket.id) : [];
    if (waits.length > 0) entry.note ??= `Waits on ${waits.join(', ')}`;
    const queued = entry.bucket === 'next' && scheduled;
    if (queued) queuePosition += 1;
    entry.queuePosition =
      entry.bucket === 'next' ? (previous?.queuePosition ?? (queued ? queuePosition : undefined)) : undefined;
    if (index == null) merged.push(entry);
    else merged[index] = entry;
  }
  return merged;
}
