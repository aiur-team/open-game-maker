import { schema } from '@ogm/db';
import { and, eq, isNotNull, sql } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { sourceError } from './incomplete-log.js';
import { createOpenPullsReader } from './open-pulls.js';
import { createTicketLookup } from './lookup.js';
import {
  createTrackerReader,
  issueUrl,
  listIssues,
  TrackerError,
  trackerTicket,
  type IssueRow,
  type Repository,
  type TrackerSnapshot,
  type TrackerTicket,
} from './tracker.js';
import { unreadable, workReader } from './work-view.js';

/** How often GitHub is asked what changed. */
const CHECK_MS = 20_000;
/** A copy last checked longer ago than this is stale. */
const STALE_MS = 120_000;
/** Changes are asked for from a little before the newest one known, so none in that same second is missed. */
const OVERLAP_MS = 60_000;
/** The changes never tell that a ticket was deleted or moved to another repository. Reading them all does. */
const READ_ALL_MS = 6 * 3_600_000;
/** The pause after a failure for which GitHub names no time. */
const RETRY_MS = 60_000;
/** How many tickets that just closed are read at once, and how often each at most. */
const NOTED_AT_ONCE = 50;
const NOTE_TRIES = 5;
/** Older than any repository here. GitHub answers a date in 1970 with an empty list. */
const BEGINNING = '2000-01-01T00:00:00Z';

/** What is used of a closed ticket: its address follows from its number, and no reader asks when it last changed. */
type StoredTicket = Omit<TrackerTicket, 'url' | 'updatedAt'>;
/** A repository's closed tickets, with every change up to `since` by GitHub's clock. */
type Copy = { since: string; readAt: number; tickets: StoredTicket[] };

const keyOf = (repo: Repository) => `closed-tickets:${repo.owner}/${repo.name}`.toLowerCase();

/** Keeps a copy for the next start, unless another API process has kept a newer one. */
function store(deps: AppDeps, repo: Repository, copy: Copy): void {
  const value = JSON.stringify(copy);
  deps.db
    .insert(schema.appMeta)
    .values({ key: keyOf(repo), value })
    .onConflictDoUpdate({
      target: schema.appMeta.key,
      set: { value },
      setWhere: sql`json_extract(${schema.appMeta.value}, '$.since') <= ${copy.since}`,
    })
    .run();
}

/** `base` after the changes in `rows`, which GitHub lists newest first. */
function withChanges(repo: Repository, base: Copy, rows: IssueRow[]): Copy {
  const tickets = new Map(base.tickets.map((ticket) => [ticket.ticket, ticket]));
  for (const row of rows) {
    const changed = trackerTicket(repo, row);
    if (!changed) continue;
    const { ticket, title, closedAt, outcome } = changed;
    // Only the labels that say whose ticket it is and how it ended.
    const labels = changed.labels.filter((label) => /^\s*(?:game|agent):/iu.test(label));
    if (closedAt) tickets.set(ticket, { ticket, title, labels, closedAt, outcome });
    // Open, perhaps reopened.
    else tickets.delete(ticket);
  }
  const newest = rows[0]?.updated_at;
  return {
    since: typeof newest === 'string' && newest > base.since ? newest : base.since,
    readAt: base.readAt,
    tickets: [...tickets.values()].sort((a, b) => Number(a.ticket) - Number(b.ticket)),
  };
}

/** The tickets that closed between two copies. */
function closedSince(before: Copy, after: Copy): string[] {
  const known = new Map(before.tickets.map((ticket) => [ticket.ticket, ticket.closedAt]));
  return after.tickets.flatMap(({ ticket, closedAt }) => (known.get(ticket) === closedAt ? [] : [ticket]));
}

/** One repository's copy and the checks that keep it up to date. */
function repositoryCopy(deps: AppDeps, github: { token: string; fetcher: typeof fetch }, repo: Repository) {
  const row = deps.db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, keyOf(repo)))
    .get();
  let copy = row ? (JSON.parse(row.value) as Copy) : null;
  let checkedAt = 0;
  let asked: { query: string; etag: string | null } = { query: '', etag: null };
  let retryAt = 0;
  let running: Promise<void> | null = null;
  const unnoted: { ticket: string; tries: number }[] = [];

  async function readAll(): Promise<Copy> {
    const base = { since: copy?.since ?? BEGINNING, readAt: Date.now(), tickets: [] };
    // Open ones too, so that a ticket reopened meanwhile stays listed. If it left, the next page would skip another.
    const { rows } = await listIssues(github, repo, 'state=all&sort=updated&direction=desc');
    return withChanges(repo, base, rows);
  }

  /** Adds what changed since `base` was read, and answers requests from the result. */
  async function catchUp(base: Copy): Promise<void> {
    const from = new Date(Date.parse(base.since) - OVERLAP_MS).toISOString();
    const query = `state=all&sort=updated&direction=desc&since=${from}`;
    const { rows, etag } = await listIssues(github, repo, query, asked.query === query ? asked.etag : null);
    const before = copy;
    copy = withChanges(repo, base, rows);
    checkedAt = Date.now();
    asked = { query, etag };
    if (JSON.stringify(copy.tickets) !== JSON.stringify(before?.tickets)) store(deps, repo, copy);
    if (before) unnoted.push(...closedSince(before, copy).map((ticket) => ({ ticket, tries: NOTE_TRIES })));
    void noteClosed();
  }

  /** The runner notes when it first reads a ticket closed, for the task's timeline. A failed read is repeated. */
  async function noteClosed(): Promise<void> {
    const runner = workReader(deps);
    const reading = unnoted.splice(0, NOTED_AT_ONCE);
    if (!runner) return;
    const failed = await unreadable(
      runner,
      repo,
      reading.map(({ ticket }) => ticket),
    );
    for (const { ticket, tries } of reading)
      if (tries > 1 && failed.includes(ticket)) unnoted.push({ ticket, tries: tries - 1 });
  }

  /** Brings the copy up to date: one check at a time, and none while GitHub is given a pause. It never rejects. */
  function check(): Promise<void> {
    if (running) return running;
    if (retryAt > Date.now()) return Promise.resolve();
    const refresh = async () => {
      if (copy) await catchUp(copy);
      if (!copy || Date.now() - copy.readAt >= READ_ALL_MS) await catchUp(await readAll());
      retryAt = 0;
    };
    running = refresh()
      .catch((error: unknown) => {
        // Said once, not after every pause.
        if (!retryAt)
          deps.log({
            event: 'closed_tickets_unavailable',
            repo: `${repo.owner}/${repo.name}`,
            error: sourceError(error),
          });
        retryAt = (error instanceof TrackerError && error.retryAt) || Date.now() + RETRY_MS;
      })
      .finally(() => {
        running = null;
      });
    return running;
  }

  const stale = () => Date.now() - checkedAt > STALE_MS;
  return {
    check,
    /** The copy, checked in the last 2 minutes or, with `lastGood`, as it is. The first ever waits for a full read. */
    async read({ lastGood = false } = {}): Promise<TrackerSnapshot> {
      if (!copy || (stale() && !lastGood)) await check();
      if (!copy) throw new Error('Ticket tracker temporarily unavailable');
      const tickets = copy.tickets.map((ticket) => ({
        ...ticket,
        updatedAt: null,
        url: issueUrl(repo, ticket.ticket),
      }));
      return { tickets, stale: stale() };
    },
  };
}

/**
 * The closed tickets of every game's repository. Reading them all takes GitHub about 20 seconds, so requests are
 * answered from a copy (#3789). It is kept in `app_meta`, where it survives a restart, and a timer asks GitHub only for
 * what changed. When GitHub can't be read, the last good copy stays.
 */
export function createClosedTickets(deps: AppDeps, token: string, fetcher: typeof fetch = globalThis.fetch) {
  const copies = new Map<string, ReturnType<typeof repositoryCopy>>();
  const copyOf = (repo: Repository) => {
    const copy = copies.get(keyOf(repo)) ?? repositoryCopy(deps, { token, fetcher }, repo);
    copies.set(keyOf(repo), copy);
    return copy;
  };
  return {
    read: (repo: Repository, options?: { lastGood?: boolean }) => copyOf(repo).read(options),
    /** Keeps the copies up to date from now on: every game's repository, and any other that was asked for. */
    start(): () => void {
      const { githubOwner, githubRepo } = schema.games;
      const tick = () => {
        const linked = deps.db
          .selectDistinct({ owner: githubOwner, name: githubRepo })
          .from(schema.games)
          .where(and(isNotNull(githubOwner), isNotNull(githubRepo)))
          .all();
        for (const { owner, name } of linked) copyOf({ owner: owner!, name: name! });
        for (const copy of copies.values()) void copy.check();
      };
      tick();
      const timer = setInterval(tick, CHECK_MS);
      timer.unref();
      return () => clearInterval(timer);
    },
  };
}

/** Connects the games' tickets on GitHub. The prod role has no token and no route that reads them (#3324). */
export function startTracker(deps: AppDeps, token: string | undefined): () => void {
  if (!token) return () => {};
  const closed = createClosedTickets(deps, token);
  deps.registry.trackerTickets = createTrackerReader(token, closed.read);
  deps.registry.trackerTicket = createTicketLookup(token);
  deps.registry.openPulls = createOpenPullsReader(token);
  return closed.start();
}
