import { schema, type Db } from '@ogm/db';
import { and, eq, gte, isNull, lte, or } from 'drizzle-orm';

import { dayKey } from './reset.js';

// Charge the full cap for every day a draft may have run, including the day it stops. This is
// conservative when actual usage is unavailable and keeps reservations after the draft is deleted.
export function draftCharges(db: Db, now: Date, zone: string, userId?: string): number {
  const where = userId ? eq(schema.draftBudget.userId, userId) : undefined;
  const today = dayKey(now, zone);
  // Include a wide UTC window around this local day before applying exact local-day checks.
  const start = new Date(`${today}T00:00:00.000Z`);
  const from = new Date(start.getTime() - 2 * 86_400_000).toISOString();
  const to = new Date(start.getTime() + 3 * 86_400_000).toISOString();
  return db
    .select()
    .from(schema.draftBudget)
    .where(
      and(
        where,
        lte(schema.draftBudget.startedAt, to),
        or(isNull(schema.draftBudget.settledAt), gte(schema.draftBudget.settledAt, from)),
      ),
    )
    .all()
    .reduce((total, row) => {
      const started = dayKey(new Date(row.startedAt), zone);
      const ended = row.settledAt === null ? null : dayKey(new Date(row.settledAt), zone);
      return started <= today && (ended === null || ended >= today) ? total + row.capMicroUsd : total;
    }, 0);
}
