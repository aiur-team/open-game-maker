import { PARENT_TICKET_KEY } from '@ogm/builder';
import { JobPlan } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

/** What a ticket's job plan says the task is. The plan's summary stays out: a planner writes it for the worker. */
export type TaskPlan = { included: string[]; excluded: string[]; acceptance: string[] };

/** Whether a planner filed this job as a step of its game's plan (`admitPlannerChild`). */
export function plannedStep(db: Db, jobId: string | undefined): boolean {
  if (jobId === undefined) return false;
  const { jobs } = schema;
  const job = db.select({ key: jobs.idempotencyKey }).from(jobs).where(eq(jobs.id, jobId)).get();
  return job?.key?.startsWith('planner:') ?? false;
}

/** Whether the ticket is a step of its game's plan, from our planner or handed in by an outside agent. */
export function isPlanStep(db: Db, jobId: string | undefined, issue: number): boolean {
  if (jobId === undefined || plannedStep(db, jobId)) return jobId !== undefined;
  const { jobs, jobTickets } = schema;
  const row = db
    .select({ worker: jobs.worker, key: jobTickets.key })
    .from(jobTickets)
    .innerJoin(jobs, eq(jobs.id, jobTickets.jobId))
    .where(and(eq(jobs.id, jobId), eq(jobTickets.issueNumber, issue)))
    .get();
  return row?.worker === 'external' && row.key !== PARENT_TICKET_KEY;
}

/**
 * A ticket's scope and acceptance lines from the job that filed it (#3661), empty for a ticket no job filed. The scope
 * is the whole request's; the acceptance lines are the ones of the plan ticket this issue was filed for.
 */
export function taskPlan(db: Db, jobId: string | undefined, issue: number): TaskPlan {
  const row =
    jobId === undefined
      ? undefined
      : db
          .select({ plan: schema.jobs.plan, key: schema.jobTickets.key })
          .from(schema.jobs)
          .leftJoin(
            schema.jobTickets,
            and(eq(schema.jobTickets.jobId, schema.jobs.id), eq(schema.jobTickets.issueNumber, issue)),
          )
          .where(eq(schema.jobs.id, jobId))
          .get();
  const plan = row && JobPlan.safeParse(JSON.parse(row.plan)).data;
  return {
    included: plan?.scope.included ?? [],
    excluded: plan?.scope.excluded ?? [],
    acceptance: plan?.tickets.find(({ key }) => key === row?.key)?.acceptanceCriteria ?? [],
  };
}
