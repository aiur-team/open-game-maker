import { schema, type Db } from '@ogm/db';
import { desc, eq } from 'drizzle-orm';

import { safeMicro, usdToMicro } from '../budget/micro.js';
import type { CostTarget } from './providers.js';

/** Who does it: a user's id, or the limit itself. */
export type By = { userId: string } | 'limit';
export type ControlRow = typeof schema.costControls.$inferSelect;
type EventRow = typeof schema.costEvents.$inferSelect;

const { costControls, costEvents } = schema;
const HISTORY = 20;
const who = (by: By) => (by === 'limit' ? by : by.userId);

export const controlRows = (db: Db): Map<string, ControlRow> =>
  new Map(
    db
      .select()
      .from(costControls)
      .all()
      .map((row) => [row.provider, row]),
  );

/** The newest changes first. */
export const eventsOf = (db: Db, id: CostTarget): EventRow[] =>
  db.select().from(costEvents).where(eq(costEvents.provider, id)).orderBy(desc(costEvents.id)).limit(HISTORY).all();

function change(
  db: Db,
  id: CostTarget,
  by: By,
  now: Date,
  apply: (row: ControlRow) => { set: Partial<ControlRow>; events: Pick<EventRow, 'kind'>[] },
): boolean {
  return db.transaction((tx) => {
    const mine = eq(costControls.provider, id);
    tx.insert(costControls).values({ provider: id }).onConflictDoNothing().run();
    const { set, events } = apply(tx.select().from(costControls).where(mine).get()!);
    if (Object.keys(set).length) tx.update(costControls).set(set).where(mine).run();
    for (const event of events)
      tx.insert(costEvents)
        .values({ provider: id, at: now.toISOString(), by: who(by), ...event })
        .run();
    return events.length > 0;
  });
}

const limitChange = (row: ControlRow, limitUsd: number) => {
  const limitMicroUsd = safeMicro(usdToMicro(limitUsd.toFixed(2)));
  if (limitMicroUsd === row.limitMicroUsd) return { set: {}, events: [] };
  return {
    // A new limit is watched from the start: its own alert, and no exception given for the old one.
    set: { limitMicroUsd, alertedUntil: null, waivedUntil: null },
    events: [{ kind: 'limit' as const, fromMicroUsd: row.limitMicroUsd, toMicroUsd: limitMicroUsd }],
  };
};

export const setLimit = (db: Db, id: CostTarget, to: { limitUsd: number; autoStop: boolean }, by: By, now: Date) =>
  change(db, id, by, now, (row) => {
    const limit = limitChange(row, to.limitUsd);
    if (to.autoStop === row.autoStop) return limit;
    return {
      set: { ...limit.set, autoStop: to.autoStop },
      events: [...limit.events, { kind: to.autoStop ? 'auto_stop_on' : 'auto_stop_off' }],
    };
  });

/** False when it was stopped already: the first stop keeps its time and name. */
export const stopTarget = (db: Db, id: CostTarget, by: By, now: Date) =>
  change(db, id, by, now, (row) =>
    row.stoppedAt === null
      ? { set: { stoppedAt: now.toISOString(), stoppedBy: who(by) }, events: [{ kind: 'stopped' }] }
      : { set: {}, events: [] },
  );

/** Turns it back on, with a new limit or, without one, for the rest of the period whatever is spent. */
export const resumeTarget = (
  db: Db,
  id: CostTarget,
  { limitUsd, resetsAt }: { limitUsd?: number; resetsAt: string },
  by: By,
  now: Date,
) =>
  change(db, id, by, now, (row) => {
    if (row.stoppedAt === null) return { set: {}, events: [] };
    const limit = limitUsd === undefined ? { set: { waivedUntil: resetsAt }, events: [] } : limitChange(row, limitUsd);
    return {
      set: { ...limit.set, stoppedAt: null, stoppedBy: null },
      events: [...limit.events, { kind: 'resumed' }],
    };
  });

export function markAlerted(db: Db, id: CostTarget, until: string | null): void {
  db.update(costControls).set({ alertedUntil: until }).where(eq(costControls.provider, id)).run();
}
