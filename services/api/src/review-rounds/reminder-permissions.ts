import type { Db } from '@ogm/db';
import { isTaskRetired } from './task-links.js';
import { reviewStalls } from './stalls.js';
import { rotateChecks } from './ready-notification-history.js';

// Avoid repeatedly querying the tracker for retired or currently unverifiable reminders.
export function createReminderPermissions(
  db: Db,
  now: () => number,
  mayRemind?: (source: string, ticket: string) => Promise<boolean>,
) {
  const retryAt = new Map<string, number>();
  let cursor = 0;
  return async (): Promise<Set<string>> => {
    const allowed = new Set<string>();
    if (!mayRemind) return allowed;
    const time = now();
    for (const [key, until] of retryAt) if (until <= time) retryAt.delete(key);
    const candidates = new Map<string, { gameId: string; ticket: string }>();
    for (const round of reviewStalls(db, time).creator) {
      const key = JSON.stringify([round.gameId, round.ticket]);
      if (!retryAt.has(key) && !isTaskRetired(db, round.gameId, 'round', round.id))
        candidates.set(key, { gameId: round.gameId, ticket: round.ticket });
    }
    const { selected: checks, next: nextCursor } = rotateChecks([...candidates], cursor);
    cursor = nextCursor;
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(4, checks.length) }, async () => {
        while (next < checks.length) {
          const [key, { gameId, ticket }] = checks[next++]!;
          const permitted = await mayRemind(`game:${gameId}`, ticket).catch(() => false);
          if (permitted) allowed.add(key);
          else retryAt.set(key, time + 60_000);
        }
      }),
    );
    return allowed;
  };
}
