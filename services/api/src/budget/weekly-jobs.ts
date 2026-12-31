import { schema, type Db } from '@ogm/db';
import { and, eq, gte, lt, sql } from 'drizzle-orm';

import { weekWindow } from './week.js';

// Only new games have a weekly count. Edits and fixes are limited by Minerals and Gas alone (#4034).
export type WeeklyLimits = { newGames: number | null };
export const DEFAULT_WEEKLY_LIMITS: WeeklyLimits = { newGames: 2 };

export function weeklyLimits(db: Db, email: string, role?: string): WeeklyLimits {
  const row = db.select().from(schema.weeklyJobBudgets).where(eq(schema.weeklyJobBudgets.email, email)).get();
  if (row) return { newGames: row.newGames };
  return role === 'admin' ? { newGames: null } : DEFAULT_WEEKLY_LIMITS;
}

export function weeklyJobs(db: Db, userId: string, now: Date, zone: string) {
  const window = weekWindow(now, zone);
  const user = db.select({ email: schema.user.email }).from(schema.user).where(eq(schema.user.id, userId)).get();
  const address = user?.email.toLowerCase() ?? '';
  const allowed = db.select().from(schema.allowedUsers).where(eq(schema.allowedUsers.email, address)).get();
  const limits = weeklyLimits(db, address, allowed?.role);
  const started = db
    .select({ count: sql<number>`count(*)` })
    .from(schema.jobs)
    .where(
      and(
        eq(schema.jobs.creatorId, userId),
        eq(schema.jobs.kind, 'new_game'),
        sql`substr(coalesce(${schema.jobs.idempotencyKey}, ''), 1, 8) != 'planner:'`,
        gte(sql<string>`coalesce(${schema.jobs.startAt}, ${schema.jobs.createdAt})`, window.startsAt),
        lt(sql<string>`coalesce(${schema.jobs.startAt}, ${schema.jobs.createdAt})`, window.resetsAt),
      ),
    )
    .get()!.count;
  return {
    limits,
    remaining: { newGames: limits.newGames === null ? null : Math.max(0, limits.newGames - started) },
    ...window,
  };
}
