import { PARENT_TICKET_KEY } from '@ogm/builder';
import { JobPlan, ticketReference, type WorkFacts } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, asc, eq, inArray, ne, or, sql } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';
import { logIncomplete, sourceError } from '../worker-progress/incomplete-log.js';
import { belongsToGame, ticketScope } from '../worker-progress/scope.js';
import type { TrackerTicket } from '../worker-progress/tracker.js';
import {
  boardState,
  closedWithoutProof,
  settled,
  trackerRow,
  workReader,
  workRef,
} from '../worker-progress/work-view.js';
import { liveCommits } from './live.js';
import { inMakersOrder } from './plan-order.js';

/** The one build order OGM publishes itself: a planned game's, while aiur is off (#3661). */
export const PLAN_FEATURE = 'plan';

/**
 * The steps of handed-in plans that point at a ticket the game had already (#5036), the newest plan last. The ticket is
 * not the plan's own, so no row says this; a plan that was stopped no longer claims it.
 */
function pointedSteps(db: Db, gameId: string, repository: string) {
  const { jobs } = schema;
  return db
    .select({ jobId: jobs.id, plan: jobs.plan })
    .from(jobs)
    .where(
      and(
        eq(jobs.gameId, gameId),
        eq(jobs.worker, 'external'),
        ne(jobs.state, 'cancelled'),
        sql`lower(${jobs.aiurRepo}) = ${repository.toLowerCase()}`,
      ),
    )
    .orderBy(asc(jobs.createdAt))
    .all()
    .flatMap(({ jobId, plan }) =>
      (JobPlan.safeParse(JSON.parse(plan)).data?.tickets ?? []).flatMap(({ key, issue }) =>
        issue === undefined ? [] : [{ jobId, plan, key, issue, listed: 1 }],
      ),
    );
}

/**
 * The issues of a planned game's steps, oldest first: the tickets its planner filed, or those of a plan that an outside
 * agent handed in. Later requests are not steps of that
 * plan; Activity's other views list them.
 */
export function plannedIssues(db: Db, game: GameRow): number[] {
  const repository = `${game.githubOwner}/${game.githubRepo}`;
  const filed = db
    .select({ issue: schema.jobTickets.issueNumber })
    .from(schema.jobTickets)
    .innerJoin(schema.jobs, eq(schema.jobs.id, schema.jobTickets.jobId))
    .where(
      and(
        eq(schema.jobs.gameId, game.id),
        or(
          sql`substr(${schema.jobs.idempotencyKey}, 1, 8) = 'planner:'`,
          and(eq(schema.jobs.worker, 'external'), ne(schema.jobTickets.key, PARENT_TICKET_KEY)),
        ),
        sql`lower(${schema.jobTickets.repo}) = ${repository.toLowerCase()}`,
      ),
    )
    .all();
  const issues = [...filed, ...pointedSteps(db, game.id, repository)].map(({ issue }) => issue);
  return [...new Set(issues)].sort((a, b) => a - b);
}

/** Where the ticket is that a plan names as `#12` or `owner/name#12`: its number here, or `elsewhere`. */
const referenced = (need: string, repository: string) => {
  const reference = ticketReference(need);
  if (!reference) return undefined;
  const isHere = (reference.repo ?? repository).toLowerCase() === repository.toLowerCase();
  return isHere ? reference.number : 'elsewhere';
};

type StepNeeds = { needs: string[]; unfiled?: string[]; outside?: true };
/** A ticket of this game that is not a step. `closed` and `landed` are absent when nothing says so. */
type Beyond = { title: string; closed?: boolean; landed?: true };

/**
 * What each step waits for, as the plan that filed it says. `needs` holds the steps listed here; an empty list alone
 * means it needs nothing. `unfiled` holds the titles of steps of the same plan that have no ticket yet. `outside` says
 * that it also waits for a ticket that is not a step here, such as one in another repository. The reader may not be
 * allowed to see that one, so nothing else about it is said, not even how many there are. A step is left out when its
 * plan no longer lists it, or names a prerequisite that neither the plan nor a ticket knows. The request's own issue,
 * which also blocks a planner's step on GitHub, is not a step. `others` holds the numbers of tickets of this repository
 * that are not steps: they may be another game's, so `withBeyond` checks each before anything is said of it.
 */
function stepNeeds(
  db: Db,
  gameId: string,
  repository: string,
  issues: number[],
): Map<number, StepNeeds & { others: number[] }> {
  const { jobs, jobTickets } = schema;
  const isStep = and(
    inArray(jobTickets.issueNumber, issues),
    sql`lower(${jobTickets.repo}) = ${repository.toLowerCase()}`,
  );
  const plans = db.select({ id: jobTickets.jobId }).from(jobTickets).where(isStep);
  const filed = db
    .select({
      jobId: jobs.id,
      plan: jobs.plan,
      key: jobTickets.key,
      issue: jobTickets.issueNumber,
      listed: sql<number>`${isStep}`,
    })
    .from(jobTickets)
    .innerJoin(jobs, eq(jobs.id, jobTickets.jobId))
    .where(inArray(jobTickets.jobId, plans))
    .all();
  // Last, so a plan that points at a ticket says what it waits for, not the request that once filed it.
  const rows = [...filed, ...pointedSteps(db, gameId, repository)];
  const needs = new Map<number, StepNeeds & { others: number[] }>();
  for (const { jobId, plan, key, issue } of rows.filter(({ listed }) => listed)) {
    const steps = JobPlan.safeParse(JSON.parse(plan)).data?.tickets ?? [];
    const waits = steps
      .find((step) => step.key === key)
      ?.dependsOn.map((need) => ({
        ticket: rows.find((row) => row.jobId === jobId && row.key === need),
        step: steps.find((step) => step.key === need),
        reference: referenced(need, repository),
      }));
    if (!waits?.every(({ ticket, step, reference }) => ticket || step || reference)) continue;
    const named = waits.flatMap(({ ticket, step, reference }) =>
      !ticket && !step && typeof reference === 'number' ? [reference] : [],
    );
    const filed = waits.flatMap(({ ticket }) => (ticket?.listed ? [ticket.issue] : []));
    const unfiled = waits.flatMap(({ ticket, step }) => (!ticket && step ? [step.title || step.key] : []));
    needs.set(issue, {
      needs: [...new Set([...filed, ...named.filter((number) => issues.includes(number))])].map(String),
      others: [...new Set(named.filter((number) => !issues.includes(number)))],
      ...(unfiled.length > 0 && { unfiled }),
      ...(waits.some(({ ticket, reference }) => reference === 'elsewhere' || (ticket && !ticket.listed)) && {
        outside: true,
      }),
    });
  }
  return needs;
}

/**
 * Names the tickets outside the plan that this game's reader may see, by the rule of a ticket's own page. Any other one
 * only counts as `outside`, whether it is another game's, does not exist or could not be read.
 */
async function withBeyond(
  steps: ReturnType<typeof stepNeeds>,
  ticketOf: (issue: number) => Promise<Beyond | null>,
): Promise<Map<number, StepNeeds & { beyond?: Beyond[] }>> {
  const numbers = [...new Set([...steps.values()].flatMap(({ others }) => others))];
  const reads = await settled(numbers, ticketOf);
  const found = new Map(
    reads.map((read, index) => [numbers[index]!, read.status === 'fulfilled' ? read.value : null] as const),
  );
  return new Map(
    [...steps].map(([issue, { others, ...said }]) => {
      const beyond = others.flatMap((number) => found.get(number) ?? []);
      return [
        issue,
        {
          ...said,
          ...(beyond.length > 0 && { beyond }),
          ...(beyond.length < others.length && { outside: true as const }),
        },
      ];
    }),
  );
}

// The contract's word for each board state; every other lane state has a worker on it, so it reads as running.
const STATUS: Record<string, string> = {
  queued: 'queued',
  parked: 'planned',
  error: 'failed',
  stopped: 'failed',
  done: 'done',
};

function stepStatus(facts: WorkFacts, row: TrackerTicket | null, slugs: ReadonlySet<string>): string {
  if (facts.outcome === 'cancelled') return 'not_planned';
  if (closedWithoutProof(facts)) return 'closed';
  const state = boardState(facts, row?.labels ?? [], slugs);
  // Only its labels say whether a step that has not started is queued, parked or stopped: without them, nothing does.
  if (state === null) return row ? 'planned' : 'unknown';
  return STATUS[state] ?? 'running';
}

/**
 * A planned game's steps and their states in the `aiur.build_order` document the web already reads. They share one wave,
 * because a planner's step may not depend on another (`admitPlannerChild`). A step that could not be read is `unknown`,
 * which marks the whole document incomplete instead of hiding the rest.
 */
export async function plannedBuildOrder(deps: AppDeps, game: GameRow) {
  const issues = inMakersOrder(deps.db, game, plannedIssues(deps.db, game));
  if (issues.length === 0) throw new HttpError(404, 'build_order_not_found');
  const runner = workReader(deps);
  if (!runner || !game.slug || !game.githubOwner || !game.githubRepo || !deps.registry.trackerTickets)
    throw new HttpError(503, 'build_order_unavailable');
  const repo = { owner: game.githubOwner, name: game.githubRepo };
  const repository = `${repo.owner}/${repo.name}`;
  const scope = ticketScope(deps.db, game.id, game.slug, repository);
  const { slugs } = scope;
  const ticketOf = async (issue: number): Promise<Beyond | null> => {
    const row = await trackerRow(deps, repo, String(issue));
    if (!row?.title.trim() || !belongsToGame(row, scope)) return null;
    if (!row.closedAt) return { title: row.title, closed: false };
    // Closed alone does not say finished.
    const facts = await runner.read(workRef(repo, String(issue))).catch(() => undefined);
    return { title: row.title, closed: facts && facts.state === 'closed', landed: facts?.landed && true };
  };
  const [needs, rows, reads] = await Promise.all([
    withBeyond(stepNeeds(deps.db, game.id, repository, issues), ticketOf),
    settled(issues, (issue) => trackerRow(deps, repo, String(issue))),
    settled(issues, (issue) => runner.read(workRef(repo, String(issue)))),
  ]);
  const landed = reads.flatMap((read) => (read.status === 'fulfilled' && read.value.landed) || []);
  const live = await liveCommits(deps, runner, repository, game.id, landed);
  const tickets = issues.map((issue, index) => {
    const found = rows[index]!;
    const row = found.status === 'fulfilled' ? found.value : null;
    const read = reads[index]!;
    const facts = read.status === 'fulfilled' ? read.value : undefined;
    return {
      id: String(issue),
      number: issue,
      title: row?.title ?? `Task #${issue}`,
      url: row?.url ?? null,
      kind: 'executable',
      feature: PLAN_FEATURE,
      lane: PLAN_FEATURE,
      phase: 1,
      wave: 1,
      status: facts ? stepStatus(facts, row, slugs) : 'unknown',
      // Beside the contract, whose reader ignores them. `landed` and `live` are absent when nothing says so.
      ...needs.get(issue),
      closed: facts && facts.state === 'closed',
      landed: facts?.landed && true,
      live: facts?.landed && live?.has(facts.landed.commit),
    };
  });
  // Without a tracker row nothing says where a step that has not started stands.
  const unread = tickets.flatMap(({ id, status }, index) => {
    const read = reads[index]!;
    return status === 'unknown' ? [[id, read.status === 'rejected' ? sourceError(read.reason) : 'tracker_row']] : [];
  });
  const failed = unread.length > 0 ? { work: Object.fromEntries(unread) } : {};
  logIncomplete(deps.log, game.id, failed, 'game_plan_incomplete');
  const count = (...statuses: string[]) => tickets.filter(({ status }) => statuses.includes(status)).length;
  const at = new Date().toISOString();
  const known = count('unknown') === 0;
  const source = { status: known ? 'known' : 'unknown', observed_at: at };
  const progress = {
    ...source,
    total: tickets.length,
    // A step that could not be read may be done or failed, so no other number is known.
    ...(known && {
      done: count('done'),
      open: tickets.length - count('done', 'closed', 'failed', 'not_planned'),
      failed: count('failed'),
      percent: Math.round((count('done') * 100) / tickets.length),
      by_status: { running: count('running') },
    }),
  };
  return {
    contract: 'aiur.build_order',
    contract_version: 1,
    build_order_id: PLAN_FEATURE,
    title: game.title,
    repository,
    generated_at: at,
    sources: { pack: source, tracker: source, progress: source },
    progress,
    tickets,
    waves: [{ index: 1, tickets: tickets.map(({ id }) => id) }],
    edges: [],
    gates: [],
    epics: [],
    features: [],
    lanes: [{ key: PLAN_FEATURE, title: 'Plan', progress }],
    critical_path: { status: 'unknown' },
  };
}
