import { createWorkEventLog, plainWords, type WorkEvent } from '@ogm/builder';
import type { WorkRef } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, asc, eq, inArray } from 'drizzle-orm';

/**
 * An agent's own estimate of how far its ticket is (#3934), kept with its time and reason in `work_events`, and each
 * time no number could be had: which agent, which step and which error.
 */
export type Report = { percent: number; reason: string; agent: string; at: string };

/** An agent that has not reported for this long is asked, at its next turn boundary. */
export const ASK_AFTER_MS = 10 * 60_000;
/** A report older than this shows as old. */
export const OLD_AFTER_MS = 30 * 60_000;
const REPEAT_AFTER_MS = 60 * 60_000;
const LIST_FOR_MS = 24 * 60 * 60_000;

const clean = (text: string) => plainWords(text).replace(/\s+/g, ' ').trim().slice(0, 200);

/** The newest report since the ticket was last queued: an earlier round's number says nothing about this one. */
export function latestReport(db: Db, ref: WorkRef): Report | undefined {
  const log = createWorkEventLog(db);
  const report = log.list(ref, 'progress.reported').at(-1);
  if (!report) return undefined;
  const queued = log.list(ref, 'ticket.queued').at(-1);
  if (queued && queued.at > report.at) return undefined;
  const { percent, reason, agent } = report.detail;
  return { percent: Number(percent), reason: String(reason), agent: String(agent), at: report.at };
}

export const isOld = (at: string, now = Date.now()) => now - Date.parse(at) > OLD_AFTER_MS;

export function recordReport(db: Db, ref: WorkRef, input: Omit<Report, 'at'>, now = new Date()): Report {
  const detail = { percent: input.percent, reason: clean(input.reason), agent: input.agent };
  return { ...detail, at: createWorkEventLog(db, () => now).record(ref, 'progress.reported', detail) };
}

/** Records why a ticket has no number; the same failure is kept once an hour, however often it is polled. */
export function recordMissing(
  db: Db,
  ref: WorkRef,
  failure: { agent: string; step: string; error: string },
  now = new Date(),
): void {
  const log = createWorkEventLog(db, () => now);
  const detail = { agent: failure.agent, step: clean(failure.step), error: clean(failure.error) };
  const last = log.list(ref, 'progress.failed').at(-1);
  const same = (event: WorkEvent) =>
    event.detail.step === detail.step &&
    event.detail.error === detail.error &&
    now.getTime() - Date.parse(event.at) < REPEAT_AFTER_MS;
  if (!last || !same(last)) log.record(ref, 'progress.failed', detail);
}

export type Missing = { repo: string; issue: number; agent: string; step: string; error: string; at: string };

/** For the hourly check: each ticket's newest failure of the last day that no later report has answered. */
export function listMissing(db: Db, now = Date.now()): Missing[] {
  const rows = db
    .select()
    .from(schema.workEvents)
    .where(inArray(schema.workEvents.kind, ['progress.reported', 'progress.failed']))
    .orderBy(asc(schema.workEvents.id))
    .all();
  const open = new Map<string, Missing>();
  for (const { repo, issue, kind, at, detail } of rows) {
    const key = `${repo}#${issue}`;
    if (kind === 'progress.reported') open.delete(key);
    else {
      const { agent, step, error } = JSON.parse(detail) as Record<string, string>;
      open.set(key, { repo, issue, agent: agent!, step: step!, error: error!, at });
    }
  }
  return [...open.values()].filter((item) => now - Date.parse(item.at) < LIST_FOR_MS);
}

/**
 * When the ticket's current run started, by its history; undefined while it waits or once it is closed. `launchedAt` is
 * the launcher's own time, which is earlier when nobody had read the ticket yet.
 */
export function startedAt(db: Db, ref: WorkRef): { at: string; launchedAt?: string } | undefined {
  const last = db
    .select({ kind: schema.workEvents.kind, at: schema.workEvents.at, detail: schema.workEvents.detail })
    .from(schema.workEvents)
    .where(
      and(
        eq(schema.workEvents.repo, ref.repo.toLowerCase()),
        eq(schema.workEvents.issue, ref.issue),
        inArray(schema.workEvents.kind, ['ticket.queued', 'ticket.started', 'ticket.closed']),
      ),
    )
    .orderBy(asc(schema.workEvents.id))
    .all()
    .at(-1);
  if (last?.kind !== 'ticket.started') return undefined;
  const { launchedAt } = JSON.parse(last.detail) as { launchedAt?: string };
  return { at: last.at, ...(launchedAt ? { launchedAt } : {}) };
}

/**
 * Whether to add the question to a prompt the agent is about to get anyway: nothing heard for ten minutes, and its job
 * is neither finished nor paused. The launcher's side rules out a ticket that waits.
 */
export function askDue(db: Db, ref: WorkRef, now = Date.now()): boolean {
  if (createWorkEventLog(db).latest(ref, ['ticket.queued', 'ticket.started', 'ticket.closed']) === 'ticket.closed')
    return false;
  const states = db
    .select({ state: schema.jobs.state, repo: schema.jobs.aiurRepo })
    .from(schema.jobs)
    .where(eq(schema.jobs.aiurIssueNumber, ref.issue))
    .all()
    .filter((job) => job.repo?.toLowerCase() === ref.repo.toLowerCase());
  if (states.some(({ state }) => ['paused_budget', 'done', 'failed', 'cancelled'].includes(state))) return false;
  const last = latestReport(db, ref);
  return !last || now - Date.parse(last.at) >= ASK_AFTER_MS;
}
