import { schema } from '@ogm/db';
import { Notification } from '@ogm/contracts';
import { and, asc, eq, gt, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';

import type { AppDeps } from '../app/types.js';
import { getNotifyRuntime } from './routes.js';
import { insertNotification } from './store.js';

// Phones register with prod, and what they are told happens in the studio. The studio hands those notices over by
// itself. Prod keeps each under its id, so one that comes again is told once, and says which ones it is done with (#34).

const EVERY_MS = 30_000;
const PAGE = 50;
const HOUR_MS = 60 * 60_000;
/** How long after it was told in the studio it is still news: a review is often answered soon, a game stays playable. */
const NEWS_MS = { 'review.ready': HOUR_MS, 'build.done': 24 * HOUR_MS, 'energy.reminder': 24 * HOUR_MS };
/** A notice can wait for days until it is sure. */
const LOOK_BACK_MS = 14 * 24 * HOUR_MS;

type Row = typeof schema.notifications.$inferSelect;
type Data = Record<string, string | number>;

function dataOf(row: Row): Data | undefined {
  try {
    return JSON.parse(row.dataJson ?? '{}') as Data;
  } catch {
    return undefined;
  }
}

/** The only three that reach a phone: a game is playable, reviews are ready, and a reminder the person asked for. */
function reachesPhone(row: Row, data: Data | undefined, now: number): data is Data {
  // Broken, or the studio is still finding out whether it holds.
  if (!data || data.deliveryPending === 1) return false;
  if (row.kind === 'build.done' && typeof data.firstPlayableGameId !== 'string') return false;
  // Its rounds were all answered before anybody was told.
  if (row.kind === 'review.ready' && data.items === '[]') return false;
  const told = Date.parse(String(data.toldAt ?? row.createdAt));
  return now - told < NEWS_MS[row.kind as keyof typeof NEWS_MS];
}

const Handed = Notification.omit({ createdAt: true, readAt: true }).strict();
type Handed = z.output<typeof Handed>;
const Done = z.object({ done: z.array(z.string()) });

function noticesForPhones({ db }: AppDeps, now: number, sent: ReadonlySet<string>): unknown[] {
  const { notifications: table } = schema;
  const since = gt(table.createdAt, new Date(now - LOOK_BACK_MS).toISOString());
  const kinds = inArray(table.kind, Object.keys(NEWS_MS));
  const rows = db
    .select()
    .from(table)
    .where(and(kinds, since, isNull(table.readAt)))
    .orderBy(asc(table.createdAt))
    .all();
  return rows
    .flatMap((row) => {
      const data = dataOf(row);
      if (sent.has(row.id) || !reachesPhone(row, data, now)) return [];
      const { id, userId, kind, title, body, url } = row;
      const { firstPlayableGameId } = data;
      return {
        ...{ id, userId, kind, title, body },
        ...(url !== null && { url }),
        ...(firstPlayableGameId !== undefined && { data: { firstPlayableGameId } }),
      };
    })
    .slice(0, PAGE);
}

/** Studio: hands prod its new notices now and every half minute. Off until prod is the source of the accounts. */
export function startNoticeHandover(deps: AppDeps, intervalMs = EVERY_MS): { stop: () => void } {
  const sent = new Set<string>();
  let running = false;
  const run = async () => {
    const { identitySource, prodApiUrl, promotionToken } = deps.config;
    if (running || identitySource !== 'prod' || !prodApiUrl || !promotionToken) return;
    running = true;
    try {
      const notices = noticesForPhones(deps, Date.now(), sent);
      if (!notices.length) return;
      const response = await fetch(new URL('/internal/sync/notices', prodApiUrl), {
        method: 'POST',
        headers: { authorization: `Bearer ${promotionToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ notices }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error(`prod answered ${response.status}`);
      for (const id of Done.parse(await response.json()).done) sent.add(id);
    } catch (error) {
      deps.log({ event: 'notices_not_handed_over', reason: (error as Error).message });
    } finally {
      running = false;
    }
  };
  void run();
  const timer = setInterval(() => void run(), intervalMs);
  return { stop: () => clearInterval(timer) };
}

export const HandedOver = z.object({ notices: z.array(z.looseObject({ id: z.string() })).max(PAGE) }).strict();

/** Prod: keeps the notice, unless it has it, and tells its phones. False when none could be reached for now. */
async function take(deps: AppDeps, { id, ...notice }: Handed): Promise<boolean> {
  const { notifications, user } = schema;
  const isThis = eq(notifications.id, id);
  const here = deps.db.select().from(notifications).where(isThis).get();
  if (here && dataOf(here)?.deliveryPending !== 1) return true;
  if (!deps.db.select().from(user).where(eq(user.id, notice.userId)).get()) return true;
  const data = { ...notice.data, deliveryPending: 1 };
  const stored = here
    ? { ...notice, id, createdAt: here.createdAt, readAt: here.readAt }
    : insertNotification(deps.sqlite, { ...notice, data }, { id });
  if (!(await getNotifyRuntime(deps).reachPhones(stored))) return false;
  const dataJson = JSON.stringify({ ...data, deliveryPending: 0 });
  deps.db.update(notifications).set({ dataJson }).where(isThis).run();
  return true;
}

/** Prod: the ids that the studio need not send again. One that fits no notice of ours holds up no other. */
export async function takeNotices(deps: AppDeps, notices: z.output<typeof HandedOver>['notices']): Promise<string[]> {
  const done = await Promise.all(
    notices.map(async (raw) => {
      const notice = Handed.safeParse(raw);
      if (!notice.success) deps.log({ event: 'notice_not_taken', id: raw.id });
      return !notice.success || (await take(deps, notice.data)) ? [raw.id] : [];
    }),
  );
  return done.flat();
}
