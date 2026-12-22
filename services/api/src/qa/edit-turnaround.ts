import { sql } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';

// Stages with no durable row of their own elsewhere. They arrive on the `turnaround.stage` app event and are kept in
// app_meta; every other stage is read from the table that already owns its timestamp, so there is one source of truth.
// first_commit has no producer yet: aiur's exported feed catalog has no branch.push topic to subscribe to. asked and
// ticketed are recorded by an edit filed straight to the tracker rather than through a job (#3312).
export type RecordedStage =
  'asked' | 'ticketed' | 'first_commit' | 'live_ready' | 'merged' | 'cdn_verified' | 'promoted';
export type TurnaroundStageEvent = { repo: string; ticket: number; stage: RecordedStage; at: string; ref: string };

export type TurnaroundEvent = {
  stage: 'dispatched' | 'card_visible' | 'verdict' | RecordedStage;
  at: string;
  verdict?: 'approved' | 'needs_work' | 'kill';
};
export type TurnaroundTicket = { repo: string; ticket: number; events: TurnaroundEvent[] };

const PREFIX = 'turnaround:';
const RECORDED = new Set<string>([
  'asked',
  'ticketed',
  'first_commit',
  'live_ready',
  'merged',
  'cdn_verified',
  'promoted',
]);
const CREATOR_EDIT = new Set<string>(['asked', 'live_ready']);

/** First write wins: a generation or a promotion seen again keeps the time it was first recorded. */
export function recordTurnaroundStage(db: Db, event: TurnaroundStageEvent): void {
  db.insert(schema.appMeta)
    .values({
      key: `${PREFIX}${event.repo.toLowerCase()}#${event.ticket}:${event.stage}:${event.ref}`,
      value: JSON.stringify({ at: event.at }),
    })
    .onConflictDoNothing()
    .run();
}

/** Every creator-edit ticket (one that began as a conversation turn, has a live preview or a review card) with any
 *  stage at or after `since`, each with every stage event it reached. */
export function editTurnaroundTickets(db: Db, since: Date): TurnaroundTicket[] {
  const tickets = new Map<string, TurnaroundTicket & { creatorEdit: boolean }>();
  const add = (name: string, ticket: number, event: TurnaroundEvent | null, creatorEdit = false) => {
    if (!event?.at || !Number.isSafeInteger(ticket) || ticket <= 0) return;
    const repo = name.toLowerCase();
    const key = `${repo}#${ticket}`;
    const row = tickets.get(key) ?? { repo, ticket, events: [], creatorEdit: false };
    tickets.set(key, row);
    row.events.push(event);
    row.creatorEdit ||= creatorEdit;
  };

  for (const row of db.all<{ repo: string; ticket: number; asked: string; ticketed: string | null }>(sql`
    SELECT jt.repo AS repo, jt.issue_number AS ticket, MIN(t.sent_at) AS asked, MIN(jt.filed_at) AS ticketed
    FROM job_tickets jt JOIN game_conversation_turns t ON t.job_id = jt.job_id
    GROUP BY jt.repo, jt.issue_number`)) {
    add(row.repo, row.ticket, { stage: 'asked', at: row.asked }, true);
    if (row.ticketed) add(row.repo, row.ticket, { stage: 'ticketed', at: row.ticketed });
  }

  // The aiur claim: the first lifecycle change to allocated or running. A ticket filed from a job resolves its repo
  // through job_tickets; any other ticket through the game whose slug names the daemon.
  for (const row of db.all<{ repo: string | null; ticket: number; at: string }>(sql`
    SELECT COALESCE(jt.repo, lower(g.github_owner || '/' || g.github_repo)) AS repo,
           CAST(e.ticket AS INTEGER) AS ticket, MIN(e.observed_at) AS at
    FROM aiur_events e
    LEFT JOIN job_tickets jt ON jt.job_id = e.job_id AND jt.issue_number = CAST(e.ticket AS INTEGER)
    LEFT JOIN games g ON g.slug = e.daemon_slug
    WHERE e.topic LIKE 'ticket.%.lifecycle.changed' AND json_extract(e.payload, '$.lifecycle') IN ('allocated', 'running')
    GROUP BY COALESCE(jt.repo, lower(g.github_owner || '/' || g.github_repo)), CAST(e.ticket AS INTEGER)`)) {
    if (row.repo) add(row.repo, row.ticket, { stage: 'dispatched', at: row.at });
  }

  // With aiur off the NUC launcher starts the worker: its own start time, or when the poller first saw the ticket move.
  for (const row of db.all<{ repo: string; ticket: number; at: string }>(sql`
    SELECT repo, issue AS ticket, MIN(COALESCE(json_extract(detail, '$.launchedAt'), at)) AS at
    FROM work_events WHERE kind = 'ticket.started' GROUP BY repo, issue`))
    add(row.repo, row.ticket, { stage: 'dispatched', at: row.at });

  for (const row of db.all<{
    repo: string;
    ticket: number;
    posted: string;
    verdict: NonNullable<TurnaroundEvent['verdict']> | null;
    at: string | null;
  }>(sql`
    SELECT lower(g.github_owner || '/' || g.github_repo) AS repo, CAST(r.ticket AS INTEGER) AS ticket,
           r.posted_at AS posted, COALESCE(r.verdict, o.verdict) AS verdict, COALESCE(r.verdict_at, o.answered_at) AS at
    FROM review_rounds r JOIN games g ON g.id = r.game_id
    LEFT JOIN older_review_feedback o ON o.round_id = r.id
    WHERE r.track != 'prototype-publish' AND g.github_owner IS NOT NULL AND g.github_repo IS NOT NULL
      AND r.ticket GLOB '[1-9]*' AND r.ticket NOT GLOB '*[^0-9]*'`)) {
    add(row.repo, row.ticket, { stage: 'card_visible', at: row.posted }, true);
    if (row.verdict && row.at) add(row.repo, row.ticket, { stage: 'verdict', at: row.at, verdict: row.verdict });
  }

  // Keys sort inside the prefix range, so the primary key index serves this read.
  for (const row of db.all<{ key: string; value: string }>(sql`
    SELECT key, value FROM app_meta WHERE key >= ${PREFIX} AND key < ${'turnaround;'}`)) {
    const match = /^turnaround:(.+)#(\d+):([a-z_]+):/u.exec(row.key);
    if (!match || !RECORDED.has(match[3]!)) continue;
    let at: unknown;
    try {
      at = (JSON.parse(row.value) as { at?: unknown }).at;
    } catch {
      continue;
    }
    if (typeof at === 'string')
      add(match[1]!, Number(match[2]), { stage: match[3] as RecordedStage, at }, CREATOR_EDIT.has(match[3]!));
  }

  const floor = since.getTime();
  return [...tickets.values()]
    .filter((row) => row.creatorEdit && row.events.some((event) => Date.parse(event.at) >= floor))
    .map(({ repo, ticket, events }) => ({
      repo,
      ticket,
      events: events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
    }))
    .sort((a, b) => Date.parse(a.events[0]!.at) - Date.parse(b.events[0]!.at));
}
