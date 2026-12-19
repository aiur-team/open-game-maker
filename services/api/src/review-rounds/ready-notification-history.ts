import type { AppDeps } from '../app/types.js';
import { REVIEW_NOTIFICATION_COOLDOWN_MS } from './notification-cooldown.js';

export type Candidate = { userId: string; key: string; ticketKey: string };
export type ReadyItem = Pick<Candidate, 'key' | 'ticketKey'>;

export function readyItems(data: Record<string, string | number>, active: Map<string, Candidate>): ReadyItem[] | null {
  try {
    if (typeof data.items === 'string') {
      const items: unknown = JSON.parse(data.items);
      if (!Array.isArray(items) || !items.length) return null;
      return items.every((item) => typeof item?.key === 'string' && typeof item?.ticketKey === 'string') ? items : null;
    }
    const keys: unknown = typeof data.keys === 'string' ? JSON.parse(data.keys) : null;
    const tickets: unknown = typeof data.ticketKeys === 'string' ? JSON.parse(data.ticketKeys) : null;
    if (
      !Array.isArray(keys) ||
      !keys.length ||
      !Array.isArray(tickets) ||
      !tickets.every((key) => typeof key === 'string')
    )
      return null;
    const items: ReadyItem[] = [];
    for (const key of keys) {
      if (typeof key !== 'string') return null;
      const candidate = active.get(key);
      const ticketKey = candidate?.ticketKey ?? (tickets.length === 1 ? tickets[0] : undefined);
      if (!ticketKey || !tickets.includes(ticketKey) || ticketKey.split(':', 1)[0] !== key.split(':')[1]) return null;
      items.push({ key, ticketKey });
    }
    return items;
  } catch {
    return null;
  }
}

export function itemData(data: Record<string, string | number>, items: readonly ReadyItem[]) {
  return {
    ...data,
    keys: JSON.stringify(items.map(({ key }) => key)),
    ticketKeys: JSON.stringify([...new Set(items.map(({ ticketKey }) => ticketKey))]),
    items: JSON.stringify(items),
  };
}

export async function checkReadyTickets(
  tickets: readonly string[],
  check?: (gameId: string, ticket: string) => Promise<boolean>,
): Promise<Set<string>> {
  const allowed = new Set<string>();
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(4, tickets.length) }, async () => {
      while (next < tickets.length) {
        const key = tickets[next++]!;
        const split = key.indexOf(':');
        if (split <= 0 || split === key.length - 1) continue;
        const valid =
          !check ||
          (await Promise.resolve()
            .then(() => check(key.slice(0, split), key.slice(split + 1)))
            .catch(() => false));
        if (valid) allowed.add(key);
      }
    }),
  );
  return allowed;
}

export function rotateChecks<T>(items: readonly T[], cursor: number): { selected: T[]; next: number } {
  if (!items.length) return { selected: [], next: 0 };
  const start = cursor % items.length;
  const count = Math.min(20, items.length);
  return {
    selected: Array.from({ length: count }, (_, index) => items[(start + index) % items.length]!),
    next: (start + count) % items.length,
  };
}

export function notificationHistory(deps: AppDeps) {
  const rows = deps.sqlite
    .prepare(
      "SELECT user_id AS userId, data_json AS dataJson, created_at AS createdAt FROM notifications WHERE kind = 'review.ready'",
    )
    .all() as { userId: string; dataJson: string | null; createdAt: string }[];
  const seenItems = new Set<string>();
  const lastNotified = new Map<string, number>();
  for (const row of rows) {
    try {
      const data = JSON.parse(row.dataJson ?? '{}') as { keys?: unknown; ticketKeys?: unknown };
      const keys: unknown = typeof data.keys === 'string' ? JSON.parse(data.keys) : [];
      if (Array.isArray(keys))
        for (const key of keys) if (typeof key === 'string') seenItems.add(`${row.userId}\0${key}`);
      const ticketKeys: unknown = typeof data.ticketKeys === 'string' ? JSON.parse(data.ticketKeys) : [];
      const timestamp = Date.parse(row.createdAt);
      if (Array.isArray(ticketKeys) && Number.isFinite(timestamp))
        for (const ticketKey of ticketKeys)
          if (typeof ticketKey === 'string') {
            const key = `${row.userId}\0${ticketKey}`;
            lastNotified.set(key, Math.max(lastNotified.get(key) ?? 0, timestamp));
          }
    } catch {
      // Ignore malformed historical notification data; it cannot attest that an item was delivered.
    }
  }
  return { seenItems, lastNotified };
}

export function isNewCandidate(
  history: ReturnType<typeof notificationHistory>,
  candidate: Candidate,
  now: Date,
): boolean {
  return (
    !history.seenItems.has(`${candidate.userId}\0${candidate.key}`) &&
    now.getTime() - (history.lastNotified.get(`${candidate.userId}\0${candidate.ticketKey}`) ?? 0) >=
      REVIEW_NOTIFICATION_COOLDOWN_MS
  );
}
