import { workFacts } from '@ogm/builder';
import type { WorkFacts, WorkRef, WorkRunner } from '@ogm/contracts';

import { aiurOff } from '../app/aiur-switch.js';
import type { GameRow } from '../games/games.js';
import type { AppDeps } from '../app/types.js';
import type { TicketDetailView } from './detail.js';
import { logIncomplete, sourceError, type FailedReads } from './incomplete-log.js';
import { workerProgress, type WorkerProgress } from './progress.js';
import { ASK_AFTER_MS, isOld, latestReport, recordMissing, startedAt, type Report } from './reports.js';
import type { ticketScope } from './scope.js';
import { isPlanStep, plannedStep, taskPlan } from './task-plan.js';
import type { TrackerTicket } from './tracker.js';

type Repository = { owner: string; name: string };
type Scope = ReturnType<typeof ticketScope>;

// Lane states the fleet writes on a started ticket, most specific first; the board shows them as Building's sub-text.
const LIVE = ['human-review', 'ci-wait', 'merging', 'rework', 'in-progress'] as const;
// Board states the game menu lists; the activity page also lists a stopped or parked open ticket.
const MENU = new Set(['queued', ...LIVE]);
const ACTIVITY = new Set([...MENU, 'error', 'parked']);
// A runner read that has not answered by then counts as failed, so a hung GitHub call never holds a menu poll.
const READ_TIMEOUT_MS = 10_000;
const READ_CONCURRENCY = 8;

/** The work runner, which serves a game's tickets while aiur is off (#3434); null while aiur still serves them. */
export function workReader(deps: AppDeps): WorkRunner | null {
  return aiurOff(deps) ? deps.registry.workRunner : null;
}

export const workRef = (repo: Repository, ticket: string): WorkRef => ({
  repo: `${repo.owner}/${repo.name}`,
  issue: Number(ticket),
});

// The lane labels a ticket carries: `agent:<state>`, or `<slug>:<state>` for one of this game's slugs.
function lanes(labels: string[], slugs: ReadonlySet<string>): string[] {
  return labels
    .map((label) => label.trim().toLowerCase())
    .filter((label) => label.startsWith('agent:') || [...slugs].some((slug) => label.startsWith(`${slug}:`)))
    .map((label) => label.replace(/^[^:]+:/u, ''));
}

/** The tickets waiting on a creator review, whose review answers stay retained while they wait. */
export function reviewTickets(tickets: TrackerTicket[], slugs: ReadonlySet<string>): string[] {
  return tickets
    .filter((ticket) => lanes(ticket.labels, slugs).includes('human-review'))
    .map((ticket) => ticket.ticket);
}

/**
 * The board state for one ticket from the runner's V1 wire state: Open is `queued` (Queued), Active is `in-progress`
 * or the lane sub-state behind Building (review, checks, merging, rework), Closed is `done` only when delivered, else
 * `stopped`. Blocked and held stay flags on the row. An open ticket with no queue label is backlog, not queued: null.
 */
export function boardState(
  facts: Pick<WorkFacts, 'state' | 'outcome'>,
  labels: string[],
  slugs: ReadonlySet<string>,
): string | null {
  if (facts.state === 'closed') return facts.outcome === 'delivered' ? 'done' : 'stopped';
  const states = lanes(labels, slugs);
  const live = LIVE.find((state) => states.includes(state));
  if (live) return live;
  if (facts.state === 'in_progress') return 'in-progress';
  if (states.includes('error')) return 'error';
  if (states.includes('todo') || states.includes('queued')) return 'queued';
  return states.includes('parked') ? 'parked' : null;
}

/** Anybody can close a ticket as completed. Only a commit on the main branch shows that its work was done. */
export const closedWithoutProof = ({ outcome, landed }: WorkFacts) => outcome === 'delivered' && !landed;

export function withTimeout<R>(read: Promise<R>, ms = READ_TIMEOUT_MS): Promise<R> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new DOMException('work read timed out', 'TimeoutError')), ms);
  });
  return Promise.race([read, late]).finally(() => clearTimeout(timer));
}

// Runs `read` over items at most READ_CONCURRENCY at a time, keeping each result or failure in place.
export async function settled<T, R>(items: T[], read: (item: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  const lane = async () => {
    for (let index = next++; index < items.length; index = next++)
      results[index] = await withTimeout(read(items[index]!)).then(
        (value) => ({ status: 'fulfilled' as const, value }),
        (reason: unknown) => ({ status: 'rejected' as const, reason }),
      );
  };
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, items.length) }, lane));
  return results;
}

/** The tickets whose read did not answer, for the log; undefined when all of them did. */
function failedReads(tickets: TrackerTicket[], reads: PromiseSettledResult<unknown>[]): FailedReads | undefined {
  const failed = reads.flatMap((read, index) =>
    read.status === 'rejected' ? [[tickets[index]!.ticket, sourceError(read.reason)]] : [],
  );
  return failed.length > 0 ? Object.fromEntries(failed) : undefined;
}

/** What an open task's checklist says. With every box ticked it still has to go live, and 100% is for what is done. */
function checklistProgress(read: PromiseSettledResult<string> | undefined): WorkerProgress {
  const workpad = read?.status === 'fulfilled' ? read.value : undefined;
  const progress = workerProgress({ runtimeSeconds: 0, workpad });
  if (read?.status === 'rejected') return { ...progress, source: 'failed' };
  return { ...progress, percent: progress.percent === null ? null : Math.min(progress.percent, 99) };
}

/** The agent's own last number stands ahead of its checklist; 100% is still only for what is done. */
function reportedProgress(report: Report): WorkerProgress {
  return {
    percent: Math.min(report.percent, 99),
    etaSeconds: null,
    source: 'report',
    ...(isOld(report.at) ? { old: true } : {}),
  };
}

/** Notes why a task being worked on has no number, so the hourly check can find the cause (#3934). */
function noteMissing(deps: AppDeps, ref: WorkRef, state: string, unread: PromiseRejectedResult | undefined) {
  const since = startedAt(deps.db, ref)?.at;
  const failure = unread
    ? { step: 'read_checklist', error: sourceError(unread.reason) }
    : (state === 'in-progress' || state === 'rework') && since && Date.now() - Date.parse(since) >= ASK_AFTER_MS
      ? { step: state, error: 'no_report' }
      : undefined;
  if (failure) recordMissing(deps.db, ref, { agent: 'worker', ...failure });
}

export type WorkRow = WorkerProgress & {
  ticket: string;
  title: string;
  state: string;
  held: boolean;
  blocked: boolean;
  /** When its worker last did something; only while it works and no fresh report says at which step (#5195). */
  activeAt?: string;
  /** Which opening of the ticket this is. Absent when the tracker did not say. */
  generation?: string;
};

/**
 * A game's open tickets as menu rows, each read through the work runner. `tickets` are already scoped to the game;
 * only those carrying a lane label are read, so backlog costs no request. A task that has started says how far it is
 * by the checklist its agent ticks off (Kevin, #1326). What did not answer is in the log; `failed` when a state was
 * among it.
 */
export async function workRows(
  deps: AppDeps,
  runner: Pick<WorkRunner, 'read'>,
  gameId: string,
  repo: Repository,
  tickets: TrackerTicket[],
  scope: Scope,
  { activity, stale }: { activity: boolean; stale: boolean },
): Promise<{ workers: WorkRow[]; failed: boolean }> {
  const listed = activity ? ACTIVITY : MENU;
  // A stale snapshot's labels may name another game by now: only this game's own job tickets are vouched for.
  const candidates = tickets.filter(
    (ticket) => (!stale || scope.owned.has(ticket.ticket)) && lanes(ticket.labels, scope.slugs).length > 0,
  );
  const results = await settled(candidates, (ticket) => runner.read(workRef(repo, ticket.ticket)));
  results.forEach((result, index) => {
    if (result.status !== 'rejected') return;
    const failure = { agent: 'worker', step: 'read_ticket', error: sourceError(result.reason) };
    recordMissing(deps.db, workRef(repo, candidates[index]!.ticket), failure);
  });
  const rows = candidates.flatMap((ticket, index) => {
    const result = results[index]!;
    if (result.status === 'rejected') return [];
    const state = boardState(result.value, ticket.labels, scope.slugs);
    return state === null || !listed.has(state) ? [] : [{ ticket, state, facts: result.value }];
  });
  const workpad = deps.registry.workerWorkpad ?? (async () => '');
  const started = rows.filter(({ state }) => state !== 'queued').map(({ ticket }) => ticket);
  const checklists = await settled(started, ({ ticket, updatedAt }) => workpad(ticket, repo, updatedAt));
  const activeAt = new Map<string, string>();
  const readActiveAt = activity ? deps.registry.workerActiveAt : null;
  const silent = rows.filter(({ ticket, state }) => {
    if (!readActiveAt || state !== 'in-progress') return false;
    const report = latestReport(deps.db, workRef(repo, ticket.ticket));
    return !report || isOld(report.at);
  });
  await settled(silent, async ({ ticket: { ticket } }) => {
    const ref = workRef(repo, ticket);
    const at = await readActiveAt!(ref);
    /* An older log is from a run before this one: an agent from outside writes none. */
    const run = startedAt(deps.db, ref);
    if (at && run && at >= (run.launchedAt ?? run.at)) activeAt.set(ticket, at);
  });
  const workers = rows.map(({ ticket, state, facts: { held, blocked, generation } }): WorkRow => {
    const index = started.indexOf(ticket);
    const ref = workRef(repo, ticket.ticket);
    const report = index < 0 ? undefined : latestReport(deps.db, ref);
    const read = checklists[index];
    const progress = report ? reportedProgress(report) : checklistProgress(read);
    if (index >= 0 && progress.percent === null)
      noteMissing(deps, ref, state, read?.status === 'rejected' ? read : undefined);
    const opening = generation ? { generation: String(generation) } : {};
    const active = activeAt.get(ticket.ticket);
    return {
      ...{ ticket: ticket.ticket, title: ticket.title, state, ...progress, held, blocked, ...opening },
      ...(active ? { activeAt: active } : {}),
    };
  });
  const failed = failedReads(candidates, results);
  const unread = failedReads(started, checklists);
  logIncomplete(deps.log, gameId, {
    ...(failed ? { work: failed } : {}),
    ...(unread ? { percent: unread } : {}),
    ...(stale ? { tracker: 'stale' } : {}),
  });
  return { workers, failed: failed !== undefined };
}

/**
 * A closed ticket's outcome in the tracker's wire words the web keys on (`Completed` is Done, anything else Stopped),
 * by the runner's own rule: `Completed` only when the work was delivered, else `Cancelled`. GitHub gives every closed
 * ticket a reason, so its row in the list is enough; without a reason the tracker's word stays. Completed says the
 * change merged, never that a build is playable: that needs the served-build proof (#3432).
 */
export function closedOutcome({ outcome, labels }: TrackerTicket): string {
  if (outcome === 'Closed') return outcome;
  const stateReason = outcome === 'Completed' ? 'completed' : 'not_planned';
  const facts = workFacts({ state: 'closed', stateReason, labels, updatedAt: '', openBlockers: 0 });
  return facts.outcome === 'delivered' ? 'Completed' : 'Cancelled';
}

/** Reads tickets through the runner, for what it records about them, and returns the ones it could not read. */
export async function unreadable(
  runner: Pick<WorkRunner, 'read'>,
  repo: Repository,
  tickets: string[],
): Promise<string[]> {
  const results = await settled(tickets, (ticket) => runner.read(workRef(repo, ticket)));
  return tickets.filter((_, index) => results[index]!.status === 'rejected');
}

// The detail panel's status keys (TicketDetail STATUS) for each board state.
const DETAIL_STATUS: Record<string, string> = {
  'in-progress': 'working',
  'ci-wait': 'ci_wait',
  'human-review': 'waiting_on_creator',
};

/**
 * Finds a game-scoped ticket's tracker row for its title, labels and link: in the shared open list, else by itself. The
 * closed list pages through everything the repository ever finished (about 35 s for 2,000), too long for a screen to wait.
 * Past its own time limit it answers null, so a slow list costs a ticket its title and lane but not its state.
 */
export async function trackerRow(deps: AppDeps, repo: Repository, ticket: string): Promise<TrackerTicket | null> {
  const read = async () => {
    const open = await deps.registry.trackerTickets!(repo, 'open').catch(() => null);
    const found = open?.tickets.find((item) => item.ticket === ticket);
    return found ?? deps.registry.trackerTicket?.(repo, ticket, { includeClosed: true }) ?? null;
  };
  return withTimeout(read()).catch(() => null);
}

/**
 * The detail panel for a ticket the work runner serves: what its plan asks for, where it stands and its PR. Media,
 * phase and the worker's timeline are aiur's; with aiur off the panel shows none rather than failing. The worker's
 * stills have their own read (`ticket-workflow/stills.ts`), so a slow copy never holds this one. The caller has checked
 * ownership.
 */
export async function workDetail(
  deps: AppDeps,
  runner: Pick<WorkRunner, 'read'>,
  repo: Repository,
  scope: Scope,
  ticket: string,
): Promise<TicketDetailView> {
  const job = scope.owned.get(ticket);
  const [facts, row] = await Promise.all([
    withTimeout(runner.read(workRef(repo, ticket))),
    trackerRow(deps, repo, ticket),
  ]);
  // Only its labels say whether a ticket that has not started is queued, parked or stopped, so it is never guessed.
  const board = boardState(facts, row?.labels ?? [], scope.slugs) ?? (row ? 'queued' : 'unknown');
  const open = facts.state !== 'closed';
  // Until a planner's step starts, its own request's issue blocks it. It reads as queued or parked, as in Build order.
  const blocked = facts.blocked && !(facts.state === 'open' && plannedStep(deps.db, job));
  // Only for a step of the plan: a planner, for one, is done without ever merging anything.
  const closed = closedWithoutProof(facts) && isPlanStep(deps.db, job, Number(ticket)) ? 'closed' : board;
  const status = open && blocked ? 'blocked' : open && facts.held ? 'held' : closed;
  const home = `https://github.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`;
  return {
    ticket,
    ...(facts.generation && { generation: String(facts.generation) }),
    title: row?.title ?? `Task #${ticket}`,
    status: DETAIL_STATUS[status] ?? status,
    phase: null,
    running: facts.state === 'in_progress',
    activity: null,
    summary: null,
    issueUrl: `${home}/issues/${ticket}`,
    pr: facts.pr
      ? {
          number: facts.pr.number,
          url: `${home}/pull/${facts.pr.number}`,
          state: facts.pr.merged ? 'merged' : 'not_merged',
          ci: null,
        }
      : null,
    media: [],
    mediaPending: 0,
    timeline: [],
    plan: taskPlan(deps.db, job, Number(ticket)),
  };
}

/** A game in its own repository has its tickets filed in the instance repository when the work runner serves it. */
export function ticketRepo(deps: AppDeps, game: GameRow): { owner: string; name: string } | undefined {
  if (!game.githubOwner || !game.githubRepo) return undefined;
  return workReader(deps) && game.githubPath === ''
    ? deps.config.instanceRepo
    : { owner: game.githubOwner, name: game.githubRepo };
}
