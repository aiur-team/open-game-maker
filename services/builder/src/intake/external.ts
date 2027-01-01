import { createHash } from 'node:crypto';

import { EXTERNAL_WORKER_LABEL, JobPlan, ticketReference } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

import { OutcomeUnknownError } from '../github/issues.js';
import { createWorkEventLog } from '../work/events.js';
import { PARENT_TICKET_KEY, parentIssueFor, type ParentIssue } from './parent.js';
import { dependencyOrder, planProblem } from './plan-order.js';
import { recordPreflightFailure } from './preflight-failure.js';
import { acceptanceSection, codeRepoSection, scopeSection, skillsSection, ticketHome } from './render.js';
import type { FileResult, IntakeDeps } from './types.js';

type Job = typeof schema.jobs.$inferSelect;
type TicketRow = typeof schema.jobTickets.$inferSelect;
type Issue = { title: string; body: string; labels: string[] };

/** The issue of one ticket: the one its marker finds, else a new one. A lost answer to the create is found the same way. */
async function ensureIssue(
  issues: IntakeDeps['issues'],
  repo: string,
  jobId: string,
  key: string,
  issue: Issue,
): Promise<{ number: number; created: boolean }> {
  const existing = await issues.findByMarkers(repo, jobId, key);
  if (existing) return { number: existing.number, created: false };
  try {
    return { number: (await issues.create(repo, issue)).number, created: true };
  } catch (error) {
    const found = error instanceof OutcomeUnknownError ? await issues.findByMarkers(repo, jobId, key) : null;
    if (!found) throw error;
    return { number: found.number, created: true };
  }
}

/** Every ticket of a plan has the same labels, and each write counts towards GitHub's hourly limit. */
function labelsOnce(issues: IntakeDeps['issues'], repo: string) {
  const ensured = new Set<string>();
  return async (labels: string[]) => {
    for (const label of labels) {
      if (ensured.has(label)) continue;
      await issues.ensureLabel(repo, label);
      ensured.add(label);
    }
  };
}

/**
 * What a step waits for outside its plan. Others can read the ticket, so one in another repository is not named. Nothing
 * is linked on GitHub: the studio never starts these tickets, and the reference may name a ticket we cannot read.
 */
function outsideWaits(ticket: JobPlan['tickets'][number]): string[] {
  const lines = ticket.dependsOn.flatMap((need) => {
    const outside = ticketReference(need);
    if (!outside) return [];
    return [outside.repo ? 'Waits for a ticket in another repository' : `Waits for #${outside.number}`];
  });
  return lines.length ? [[...new Set(lines)].join('\n')] : [];
}

const externalLabels = (job: Job, gameSlug: string) => [
  `feature:gm-${job.id}`,
  ...(gameSlug.length <= 45 ? [`game:${gameSlug}`] : []),
  EXTERNAL_WORKER_LABEL,
];

function externalIssue(input: {
  job: Job;
  plan: JobPlan;
  ticket: JobPlan['tickets'][number];
  parent: number;
  blockedBy: number[];
  gameSlug: string;
  codeRepo?: string;
  shippedSkills: readonly string[];
}): Issue & { sig: string } {
  const { job, plan, ticket } = input;
  const unsigned = [
    'The agent that handed this plan in builds this ticket. The studio does not start it.',
    ...codeRepoSection(input.codeRepo),
    plan.summary.trim(),
    scopeSection(plan),
    acceptanceSection(ticket),
    ...(input.blockedBy.length ? [input.blockedBy.map((number) => `Blocked by #${number}`).join('\n')] : []),
    ...outsideWaits(ticket),
    `Refs #${input.parent}`,
    skillsSection(ticket, input.shippedSkills),
  ].join('\n\n');
  const title = (ticket.title ?? plan.title).trim();
  const sig = createHash('sha256').update(`${title}\n${unsigned}`).digest('hex');
  return {
    title,
    body: `${unsigned}\n\n<!-- gm-job:${job.id} gm-ticket:${ticket.key} gm-sig:${sig} -->`,
    sig,
    labels: [`complexity:${job.complexity}`, ...externalLabels(job, input.gameSlug)],
  };
}

/** The issues of the plan's own steps that this one waits for, each filed by now or there before the plan. */
const blockersIn = (plan: JobPlan, ticket: JobPlan['tickets'][number], rows: ReadonlyMap<string, TicketRow>) =>
  ticket.dependsOn.flatMap((need) =>
    ticketReference(need) ? [] : [plan.tickets.find(({ key }) => key === need)?.issue ?? rows.get(need)!.issueNumber],
  );

type Parent = Pick<ParentIssue, 'title' | 'body' | 'sig' | 'labels'>;

/**
 * The parent issue of a plan for a game that exists (#5036). It asks for no new game, and it has the label of its steps,
 * so a start request cannot queue it either.
 */
function planParent(job: Job, gameSlug: string): Parent {
  const plan = JobPlan.parse(JSON.parse(job.plan));
  const unsigned = [
    'This is a plan for the game, not a task. Each step has its own ticket.',
    plan.summary.trim(),
    scopeSection(plan),
  ].join('\n\n');
  const sig = createHash('sha256').update(unsigned).digest('hex');
  return {
    title: plan.title.trim(),
    body: `${unsigned}\n\n<!-- gm-job:${job.id} gm-ticket:${PARENT_TICKET_KEY} gm-sig:${sig} -->`,
    sig,
    labels: externalLabels(job, gameSlug),
  };
}

/**
 * Files a plan that an outside agent handed in (#4696): the same parent issue as any New Game, then one issue per ticket
 * with its blockers. None gets a queue label, so nobody from the studio claims one. A revised plan runs through here
 * again: a changed ticket is rewritten, a new one is filed and one that the plan dropped is closed. A step that points at
 * a ticket of the game gets none, and that ticket is neither changed nor recorded as this job's: it has its own.
 */
async function filePlan(
  deps: IntakeDeps,
  input: { repo: string; codeRepo?: string; job: Job; gameSlug: string; parent: Parent; now: () => Date },
): Promise<FileResult> {
  const { repo, job, parent, now } = input;
  const { db, issues } = deps;
  const plan = JobPlan.parse(JSON.parse(job.plan));
  const events = createWorkEventLog(db, now);
  const rows = new Map<string, TicketRow>(
    db
      .select()
      .from(schema.jobTickets)
      .where(eq(schema.jobTickets.jobId, job.id))
      .all()
      .map((row) => [row.key, row]),
  );
  const rowOf = (key: string) => and(eq(schema.jobTickets.jobId, job.id), eq(schema.jobTickets.key, key));
  const ensureLabels = labelsOnce(issues, repo);

  async function file(key: string, issue: Issue & { sig: string }, blockedBy: number[]): Promise<number> {
    let row = rows.get(key);
    let reopen = false;
    let current = false;
    if (!row) {
      await ensureLabels(issue.labels);
      const found = await ensureIssue(issues, repo, job.id, key, issue);
      // One that an earlier revision dropped was closed.
      reopen = !found.created;
      current = found.created;
      // The signature follows once the blockers stand, so a filing that stops here goes on from here.
      row = db
        .insert(schema.jobTickets)
        .values({ jobId: job.id, key, issueNumber: found.number, repo, sig: 'filing' })
        .returning()
        .get();
      rows.set(key, row);
      // The work runner then reads and cancels this ticket, as it does for a ticket it queued.
      events.record({ repo, issue: found.number }, 'ticket.filed', { key: `external-${job.id}-${key}` });
    }
    const number = row.issueNumber;
    if (row.sig === issue.sig) return number;
    if (!issues.blockBy || !issues.unblockBy || !issues.blockers || !issues.update)
      throw new Error('GitHub issue updates are unavailable');
    if (!current) {
      await issues.update(repo, number, {
        title: issue.title,
        body: issue.body,
        ...(reopen ? { state: 'open' as const } : {}),
      });
      const linked = await issues.blockers(repo, number);
      for (const { key: other, issueNumber } of rows.values())
        if (other !== PARENT_TICKET_KEY && linked.includes(issueNumber) && !blockedBy.includes(issueNumber))
          await issues.unblockBy(repo, number, issueNumber);
    }
    for (const blocker of blockedBy) await issues.blockBy(repo, number, blocker, { skipClosed: true });
    db.update(schema.jobTickets).set({ sig: issue.sig, filedAt: now().toISOString() }).where(rowOf(key)).run();
    return number;
  }

  const parentSig = createHash('sha256').update(`${parent.title}\n${parent.sig}`).digest('hex');
  const parentNumber = await file(PARENT_TICKET_KEY, { ...parent, sig: parentSig }, []);
  const filed = [parentNumber];
  for (const ticket of dependencyOrder(plan.tickets, { outside: true }).filter(({ issue }) => issue === undefined)) {
    const blockedBy = blockersIn(plan, ticket, rows);
    const issue = externalIssue({
      ...input,
      plan,
      ticket,
      parent: parentNumber,
      blockedBy,
      shippedSkills: deps.skillPack.discovery.map(({ name }) => name),
    });
    filed.push(await file(ticket.key, issue, blockedBy));
  }

  const planned = new Set([PARENT_TICKET_KEY, ...plan.tickets.map(({ key }) => key)]);
  for (const row of rows.values()) {
    if (planned.has(row.key) || row.terminalState !== null) continue;
    if (!issues.close) throw new Error('issue closer unavailable');
    await issues.close(repo, row.issueNumber);
    // Without its row the ticket no longer counts, so a dropped one cannot end the job as cancelled.
    db.delete(schema.jobTickets).where(rowOf(row.key)).run();
  }

  const changed = db
    .update(schema.jobs)
    .set({
      state: 'filed',
      failureReasons: null,
      backend: 'github', // The work runner reads and cancels these, whatever `deps.backend` is; aiur never does.
      aiurRepo: repo,
      aiurIssueNumber: parentNumber,
      updatedAt: now().toISOString(),
    })
    .where(and(eq(schema.jobs.id, job.id), eq(schema.jobs.state, 'admitted')))
    .run().changes;
  if (!changed) return { skipped: 'state_changed' };
  deps.onJobChanged?.({ jobId: job.id, gameId: job.gameId, state: 'filed' });
  return { filed: true, issues: filed };
}

/** Files the job here when an outside agent builds it, and with `studio` when our own workers do. */
export async function fileByWorker(
  deps: IntakeDeps,
  jobId: string,
  now: () => Date,
  studio: (jobId: string) => Promise<FileResult>,
): Promise<FileResult> {
  if (deps.stopped?.()) return { deferred: 'stopped' };
  const found = deps.db
    .select({ job: schema.jobs, game: schema.games })
    .from(schema.jobs)
    .innerJoin(schema.games, eq(schema.jobs.gameId, schema.games.id))
    .where(and(eq(schema.jobs.id, jobId), eq(schema.jobs.worker, 'external')))
    .get();
  if (!found) return studio(jobId);
  const { job, game } = found;
  if (job.state !== 'admitted') return { skipped: `state:${job.state}` };
  const { repo, codeRepo } = ticketHome(game, deps.queueRepo);
  if (!repo) return recordPreflightFailure(deps, job, ['game repository is not provisioned']);
  if (!game.slug) return recordPreflightFailure(deps, job, ['game slug is missing']);
  const parent = job.kind === 'new_game' ? parentIssueFor(deps.db, job, game) : planParent(job, game.slug);
  if (!parent) return recordPreflightFailure(deps, job, ['new game request is missing its title']);
  const problem = planProblem(JobPlan.parse(JSON.parse(job.plan)));
  if (problem) return recordPreflightFailure(deps, job, [problem]);
  try {
    return await filePlan(deps, { repo, codeRepo, job, gameSlug: game.slug, parent, now });
  } catch (error) {
    await deps.alert?.({ code: 'github_failed', jobId, reasons: [(error as Error).message] });
    return { deferred: 'github' };
  }
}
