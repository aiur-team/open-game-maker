import { schema, type Db } from '@ogm/db';
import { and, eq, gte, isNotNull, isNull, lt, or } from 'drizzle-orm';

import { dayKey } from './reset.js';

const DAY_MS = 86_400_000;

// The query bounds cover every reset zone. Place each timestamp in its exact local day below.
function utcDay(day: string, offset: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + offset * DAY_MS).toISOString();
}

/** Sum draft charges for a current calendar window, with an exclusive end day. */
export function draftChargesInWindow(db: Db, zone: string, fromDay: string, toDay: string, userId?: string): number {
  const owner = userId ? eq(schema.draftBudget.userId, userId) : undefined;
  const from = utcDay(fromDay, -2);
  const to = utcDay(toDay, 2);
  const measured = db
    .select({ at: schema.draftTurnCharges.startedAt, cost: schema.draftTurnCharges.costMicroUsd })
    .from(schema.draftTurnCharges)
    .innerJoin(schema.draftBudget, eq(schema.draftTurnCharges.draftId, schema.draftBudget.draftId))
    .where(and(owner, gte(schema.draftTurnCharges.startedAt, from), lt(schema.draftTurnCharges.startedAt, to)))
    .all()
    .filter(({ at }) => {
      const day = dayKey(new Date(at), zone);
      return day >= fromDay && day < toDay;
    })
    .reduce((total, { cost }) => total + cost, 0);

  // Pre-migration usage cannot be reconstructed. Count its cap once, on the draft's start day.
  // An older ticket-backed worker may still spend outside the turn ledger, so keep its cap reserved
  // in the current window until the existing cleanup flow confirms it has stopped.
  const legacy = db
    .select({
      at: schema.draftBudget.startedAt,
      cost: schema.draftBudget.capMicroUsd,
      settledAt: schema.draftBudget.settledAt,
      ticketRepo: schema.gameDrafts.ticketRepo,
    })
    .from(schema.draftBudget)
    .leftJoin(schema.gameDrafts, eq(schema.draftBudget.draftId, schema.gameDrafts.id))
    .where(
      and(
        owner,
        eq(schema.draftBudget.legacyAccounting, true),
        lt(schema.draftBudget.startedAt, to),
        or(
          gte(schema.draftBudget.startedAt, from),
          and(isNull(schema.draftBudget.settledAt), isNotNull(schema.gameDrafts.ticketRepo)),
        ),
      ),
    )
    .all()
    .filter(({ at, settledAt, ticketRepo }) => {
      const day = dayKey(new Date(at), zone);
      return day < toDay && (day >= fromDay || (settledAt === null && ticketRepo !== null));
    })
    .reduce((total, { cost }) => total + cost, 0);
  return measured + legacy;
}

export function draftCharges(db: Db, now: Date, zone: string, userId?: string): number {
  const today = dayKey(now, zone);
  return draftChargesInWindow(db, zone, today, utcDay(today, 1).slice(0, 10), userId);
}
