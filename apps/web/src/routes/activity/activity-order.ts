import type { BuildOrderDocument, BuildOrderTicket } from '../../../vendor/aiur-build-order/src/index.js';
import type { ActivityEntry } from './ActivityViews';

export function activityTime(value?: string | null) {
  const timestamp = value ? Date.parse(value) : NaN;
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

const ticketKey = (gameId: string, number: number | null, id: string) => `${gameId}:${number ?? id}`;

export function ticketEntry(
  ticket: BuildOrderTicket,
  gameId: string,
  published: ActivityEntry | undefined,
  openTicket?: (gameId: string, ticket: string, title: string) => void,
): ActivityEntry {
  const closed = ['done', 'closed', 'failed', 'not_planned'].includes(ticket.status);
  const done = ticket.status === 'done' || ticket.status === 'closed';
  const queued = ticket.status === 'queued' || ticket.status === 'planned';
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
    percent: published?.percent ?? ticket.progress_percent ?? (done ? 100 : queued ? 0 : undefined),
  };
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
  const scheduled = new Set(order.waves.flatMap((wave) => wave.tickets));
  const ids = new Set([...scheduled, ...order.tickets.map((ticket) => ticket.id)]);
  const seen = new Set<string>();
  let queuePosition = 0;
  for (const id of ids) {
    const ticket = order.byId.get(id);
    if (ticket?.number == null || ticket.kind === 'umbrella' || ticket.kind === 'capstone') continue;
    const number = String(ticket.number);
    if (seen.has(number)) continue;
    seen.add(number);
    const index = existing.get(number);
    const previous = index == null ? undefined : merged[index];
    const entry = ticketEntry(ticket, gameId, previous, openTicket);
    const queued = entry.bucket === 'next' && scheduled.has(id);
    if (queued) queuePosition += 1;
    entry.queuePosition =
      entry.bucket === 'next' ? (previous?.queuePosition ?? (queued ? queuePosition : undefined)) : undefined;
    if (index == null) merged.push(entry);
    else merged[index] = entry;
  }
  return merged;
}

export function relatedEntries(
  order: BuildOrderDocument | undefined,
  entry: ActivityEntry,
  entries: ActivityEntry[],
  direction: 'after' | 'unblocks',
) {
  if (!order || !entry.ticket) return [];
  const selected = order.tickets.find((ticket) => String(ticket.number) === entry.ticket);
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
