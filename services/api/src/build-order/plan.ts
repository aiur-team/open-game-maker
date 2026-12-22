import type { WorkFacts } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, asc, eq, ne, sql } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';
import { ticketScope } from '../worker-progress/scope.js';
import { boardState, settled, trackerRow, workReader, workRef } from '../worker-progress/work-view.js';

/** The one build order OGM publishes itself: a planned game's, while aiur is off (#3661). */
export const PLAN_FEATURE = 'plan';

/**
 * The issues of a planned game's tasks, oldest first: every ticket OGM filed for it, once its planner has filed a step.
 * Later requests stay in, so Activity counts the same tasks in every view. The New Game job's own tickets stay out:
 * they record and plan the game, they don't build it.
 */
export function plannedIssues(db: Db, game: GameRow): number[] {
  const tasks = db
    .select({ issue: schema.jobTickets.issueNumber, key: schema.jobs.idempotencyKey })
    .from(schema.jobTickets)
    .innerJoin(schema.jobs, eq(schema.jobs.id, schema.jobTickets.jobId))
    .where(
      and(
        eq(schema.jobs.gameId, game.id),
        ne(schema.jobs.kind, 'new_game'),
        sql`lower(${schema.jobTickets.repo}) = ${`${game.githubOwner}/${game.githubRepo}`.toLowerCase()}`,
      ),
    )
    .orderBy(asc(schema.jobTickets.issueNumber))
    .all();
  return tasks.some(({ key }) => key?.startsWith('planner:')) ? tasks.map(({ issue }) => issue) : [];
}

// The contract's word for each board state; every other lane state has a worker on it, so it reads as running.
const STATUS: Record<string, string> = {
  queued: 'queued',
  parked: 'planned',
  error: 'failed',
  stopped: 'failed',
  done: 'done',
};

function taskStatus(facts: WorkFacts, labels: string[], slugs: ReadonlySet<string>): string {
  if (facts.outcome === 'cancelled') return 'not_planned';
  const state = boardState(facts, labels, slugs);
  return state === null ? 'planned' : (STATUS[state] ?? 'running');
}

/**
 * A planned game's tasks and their states in the `aiur.build_order` document the web already reads. They are one wave
 * with no edges: a planner's step may not depend on another (`admitPlannerChild`), and the order of a later request's
 * own tickets is not published. A task whose read failed is `unknown`, which marks the whole document incomplete
 * instead of hiding the rest.
 */
export async function plannedBuildOrder(deps: AppDeps, game: GameRow) {
  const issues = plannedIssues(deps.db, game);
  if (issues.length === 0) throw new HttpError(404, 'build_order_not_found');
  const runner = workReader(deps);
  if (!runner || !game.slug || !game.githubOwner || !game.githubRepo || !deps.registry.trackerTickets)
    throw new HttpError(503, 'build_order_unavailable');
  const repo = { owner: game.githubOwner, name: game.githubRepo };
  const repository = `${repo.owner}/${repo.name}`;
  const { slugs } = ticketScope(deps.db, game.id, game.slug, repository);
  const reads = await settled(issues, async (issue) => {
    const row = await trackerRow(deps, repo, String(issue));
    const facts = await runner.read(workRef(repo, String(issue))).catch(() => null);
    return { row, status: facts ? taskStatus(facts, row?.labels ?? [], slugs) : 'unknown' };
  });
  const tickets = issues.map((issue, index) => {
    const read = reads[index]!;
    const { row, status } = read.status === 'fulfilled' ? read.value : { row: null, status: 'unknown' };
    return {
      id: String(issue),
      number: issue,
      title: row?.title ?? `Ticket #${issue}`,
      url: row?.url ?? null,
      kind: 'executable',
      feature: PLAN_FEATURE,
      wave: 1,
      status,
      ended_at: row?.closedAt ?? null,
    };
  });
  const count = (...statuses: string[]) => tickets.filter(({ status }) => statuses.includes(status)).length;
  const at = new Date().toISOString();
  const source = { status: count('unknown') > 0 ? 'unknown' : 'known', observed_at: at };
  return {
    contract: 'aiur.build_order',
    contract_version: 1,
    build_order_id: PLAN_FEATURE,
    title: game.title,
    repository,
    generated_at: at,
    sources: { pack: source, tracker: source, progress: source },
    progress: {
      ...source,
      total: tickets.length,
      done: count('done'),
      open: tickets.length - count('done', 'failed', 'not_planned'),
      failed: count('failed'),
      percent: Math.round((count('done') * 100) / tickets.length),
      by_status: { running: count('running') },
    },
    tickets,
    waves: [{ index: 1, tickets: tickets.map(({ id }) => id) }],
    edges: [],
    gates: [],
    epics: [],
    features: [],
    lanes: [],
    critical_path: { status: 'unknown' },
  };
}
