import type { BuildOrderDocument, BuildOrderTicket } from '../../../vendor/aiur-build-order/src/index.js';
import type { ActivityEntry } from './ActivityViews';

export function activityTime(value?: string | null) {
  const timestamp = value ? Date.parse(value) : NaN;
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

/** What a task's state is called. One that waits is `queued` from the work runner and `todo` from aiur. */
export const workerStatus = (state: string | undefined) =>
  state === 'human-review'
    ? 'Needs you'
    : state === 'parked'
      ? 'Parked'
      : state === 'error'
        ? 'Stopped'
        : state === 'ci-wait'
          ? 'Waiting for checks'
          : state === 'queued' || state === 'todo'
            ? 'Queued'
            : 'Working';

const LAST = Number.MAX_SAFE_INTEGER;

/** The tasks still to come: those with a place in a queue first, then each game's others as they were filed. */
export function plannedEntries(entries: readonly ActivityEntry[]) {
  const games = entries.map(({ gameId }) => gameId);
  return entries
    .filter(({ bucket }) => bucket === 'next')
    .sort(
      (left, right) =>
        (left.queuePosition ?? LAST) - (right.queuePosition ?? LAST) ||
        games.indexOf(left.gameId) - games.indexOf(right.gameId) ||
        Number(left.ticket ?? LAST) - Number(right.ticket ?? LAST),
    );
}

export function activityWorkingCount(progress: BuildOrderDocument['progress'] | undefined) {
  const count = progress?.by_status?.running;
  return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : undefined;
}

const ticketKey = (gameId: string, number: number | null, id: string) => `${gameId}:${number ?? id}`;
const isTask = (ticket: BuildOrderTicket) => ticket.kind !== 'umbrella' && ticket.kind !== 'capstone';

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
    const queued = entry.bucket === 'next' && scheduled;
    if (queued) queuePosition += 1;
    entry.queuePosition =
      entry.bucket === 'next' ? (previous?.queuePosition ?? (queued ? queuePosition : undefined)) : undefined;
    if (index == null) merged.push(entry);
    else merged[index] = entry;
  }
  return merged;
}

/* The build-order wave a ticket is scheduled in (Activity.dc.html line 262, "Wave 2"). */
export function activityWave(order: BuildOrderDocument | undefined, entry: ActivityEntry) {
  if (!order || !entry.ticket) return undefined;
  return order.waves.find((wave) => wave.tickets.some((id) => String(order.byId.get(id)?.number) === entry.ticket))
    ?.index;
}

export function relatedEntries(
  order: BuildOrderDocument | undefined,
  entry: ActivityEntry,
  entries: ActivityEntry[],
  direction: 'after' | 'unblocks',
) {
  if (!order || !entry.ticket) return [];
  const selected = activityPlanTickets(order).find(({ ticket }) => String(ticket.number) === entry.ticket)?.ticket;
  return (
    selected?.edges.flatMap((edge) => {
      if (edge.kind !== 'depends_on') return [];
      const [from, to] = direction === 'after' ? [edge.from, edge.to] : [edge.to, edge.from];
      const other = from === selected.id ? order.byId.get(to) : undefined;
      if (!other) return [];
      const published = entries.find(
        (item) =>
          item.gameId === entry.gameId &&
          ((other.number != null && String(other.number) === item.ticket) ||
            item.key === ticketKey(entry.gameId, other.number, other.id)),
      );
      return [ticketEntry(other, entry.gameId, published)];
    }) ?? []
  );
}
